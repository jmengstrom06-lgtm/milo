// Today's 10 on Home base: the next exam, how long today is, what needs it, and Start. After the exam it asks once how it
// went. Main decides everything (main/studyToday.ts); this only shows it. Nothing to study for: no card at all.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Resume } from "../../main/lessonPlace";
import type { Ready } from "../../main/studyPlan";
import { askWords, barsOf, checkWords, estimateWords, NOT_A_SCORE, readScore, readyWords, todayWords } from "../kit/todayText";

type Reply = Extract<StudyTodayReply, { ok: true }>;
type Due = { title: string; course: string; due_iso?: string; kind?: string };
type Klass = { id: string; name: string; color: string };
/** `lesson`: only when there is no exam to plan for. */
export type Today = { reply: Reply | null; lesson: Resume | null; score: (classId: string, exam: string, score: number | null) => Promise<string> };

/** Today's plan, asked for again when the due list changes, when the student is back at this window, and now and then. */
export function useToday(M: Window["milo"], portal: string, due: Due[] | null, on: boolean): Today {
  const [reply, setReply] = useState<Reply | null>(null);
  const [lesson, setLesson] = useState<Resume | null>(null);
  const items = useRef(due);
  items.current = due;
  const asked = useRef(0);
  const load = useCallback(async () => {
    const n = ++asked.current;
    const r = await M.kit.studyToday(portal, (items.current ?? []).map(({ title, course, due_iso, kind }) => ({ title, course, due_iso, kind }))).catch(() => null);
    if (n !== asked.current) return;
    if (r?.ok) setReply(r);
    const l = r?.ok && r.plan ? null : await M.kit.studyLessonResume(null).catch(() => null);
    if (n === asked.current) setLesson(l?.ok ? l.lesson : null);
  }, [M, portal]);
  useEffect(() => {
    if (!on) return;
    void load();
    const again = () => void load();
    const t = window.setInterval(again, 5 * 60e3);
    window.addEventListener("focus", again);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("focus", again);
    };
  }, [on, load, due]);
  // while today's questions are being made, look again soon: the line about it goes when they are there
  const building = !!reply?.building;
  useEffect(() => {
    if (!building || !on) return;
    const t = window.setInterval(() => void load(), 8e3);
    return () => window.clearInterval(t);
  }, [building, on, load]);
  const score = async (classId: string, exam: string, n: number | null) => {
    const r = await M.kit.studyScore(classId, exam, n).catch(() => null);
    if (!r?.ok) throw new Error(r?.text ?? "I couldn't keep that. Try again.");
    return r.line;
  };
  return { reply, lesson, score };
}

/** Bars before "Show all". */
const MOST = 6;

export default function TodayCard({ today, classes, onStart, onLesson }: { today: Today; classes: Klass[]; onStart: (classId: string, size: number) => void; onLesson?: (id: string, over: boolean) => void }) {
  const [pressed, setPressed] = useState(false);
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false); // "Start this lesson over?"
  // what was said about a score stays on screen, though main no longer asks
  const [asked, setAsked] = useState<{ classId: string; exam: string; line: string } | null>(null);
  useEffect(() => {
    if (!pressed) return;
    const t = window.setTimeout(() => setPressed(false), 20e3);
    const back = () => setPressed(false);
    window.addEventListener("focus", back);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("focus", back);
    };
  }, [pressed]);

  const { plan, ready, estimate, ask, check, building } = today.reply ?? { plan: null, ready: [], estimate: null, ask: undefined, check: undefined, building: undefined };
  const colorOf = (id: string) => classes.find((c) => c.id === id)?.color ?? "var(--purple)";
  const nameOf = (id: string) => classes.find((c) => c.id === id)?.name ?? "";
  const over = asked ?? (ask ? { ...ask, line: "" } : null);
  const lesson = !plan && onLesson ? today.lesson : null;
  if (!plan && !over && !check && !lesson) return null;

  const bars = all ? ready : barsOf(ready, plan, MOST);
  return (
    <section className="hb-today hb-rise" aria-label={plan || over ? "Study for your next exam" : "Your lesson"}>
      {over && (
        <ScoreRow
          key={`${over.classId}|${over.exam}`}
          name={nameOf(over.classId)}
          exam={over.exam}
          color={colorOf(over.classId)}
          line={over.line}
          onScore={async (n) => setAsked({ classId: over.classId, exam: over.exam, line: await today.score(over.classId, over.exam, n) })}
        />
      )}
      {lesson && (
        <div className="hb-td-plan hb-td-lesson">
          <div className="hb-td-main">
            <span className="hb-kicker">
              <i className="hb-td-dot" style={{ background: colorOf(lesson.classId ?? "") }} aria-hidden="true" />
              YOUR LESSON
            </span>
            <h2>{asking ? "Start this lesson over?" : lesson.line}</h2>
            {lesson.title !== lesson.section && <p>{lesson.title}</p>}
            <div className="hb-row">
              {pressed ? (
                <span className="hb-td-wait" role="status">
                  <span className="hb-spin" aria-hidden="true" />
                  Opening your lesson
                </span>
              ) : asking ? (
                <>
                  <button className="hb-primary" onClick={() => (setAsking(false), setPressed(true), onLesson!(lesson.id, true))}>
                    Start over
                  </button>
                  <button className="hb-ghost" onClick={() => setAsking(false)}>
                    Keep my place
                  </button>
                </>
              ) : (
                <>
                  <button className="hb-primary" onClick={() => (setPressed(true), onLesson!(lesson.id, false))}>
                    Go on
                  </button>
                  <button className="hb-ghost" onClick={() => setAsking(true)}>
                    Start over
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="hb-td-line" aria-hidden="true">
            {Array.from({ length: lesson.of }, (_, k) => (
              <i key={k} className={k < lesson.i ? "done" : k === lesson.i ? "now" : ""} />
            ))}
          </div>
        </div>
      )}
      {plan && (
        <div className="hb-td-plan">
          <div className="hb-td-main">
            <span className="hb-kicker">
              <i className="hb-td-dot" style={{ background: colorOf(plan.classId) }} aria-hidden="true" />
              NEXT EXAM
            </span>
            <h2>{plan.line}</h2>
            <p>{todayWords(plan)}</p>
            {!plan.full && (
              <div className="hb-row">
                {pressed ? (
                  <span className="hb-td-wait" role="status">
                    <span className="hb-spin" aria-hidden="true" />
                    Getting your questions ready
                  </span>
                ) : (
                  <>
                    <button className="hb-primary" onClick={() => (setPressed(true), onStart(plan.classId, plan.minutes))}>
                      Start
                    </button>
                    {plan.sizes.filter((s) => s !== plan.minutes).map((s) => (
                      <button key={s} className="hb-ghost" aria-label={`Start with ${s} minutes`} onClick={() => (setPressed(true), onStart(plan.classId, s))}>
                        {s} min
                      </button>
                    ))}
                    {building && (
                      <span className="hb-td-wait" role="status">
                        <span className="hb-spin" aria-hidden="true" />
                        Getting your questions ready
                      </span>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="hb-td-side">
            <ul className="hb-td-bars" aria-label="How ready you are, topic by topic">
              {bars.map((r) => (
                <Bar key={r.key} r={r} />
              ))}
            </ul>
            {bars.length < ready.length && (
              <button className="hb-link" onClick={() => setAll(true)}>
                Show all {ready.length} topics
              </button>
            )}
            {estimate && <p className="hb-td-guess">{estimateWords(estimate)}</p>}
          </div>
        </div>
      )}
      {check && (
        <div className="hb-td-check">
          <p>
            <i className="hb-td-dot" style={{ background: colorOf(check.classId) }} aria-hidden="true" />
            {checkWords(check)}
          </p>
          <button className={plan ? "hb-ghost" : "hb-primary"} onClick={() => onStart(check.classId, 0)}>
            Check it
          </button>
        </div>
      )}
    </section>
  );
}

function Bar({ r }: { r: Ready }) {
  return (
    <li className={r.score === null ? "new" : ""}>
      <span className="hb-td-name" title={r.name}>
        {r.name}
      </span>
      <span className="hb-td-bar" aria-hidden="true">
        {r.score !== null && <i style={{ width: `${Math.max(3, r.score)}%` }} />}
      </span>
      <span className="hb-td-num">
        {readyWords(r)}
        {r.due && <em>due</em>}
      </span>
    </li>
  );
}

/** "How did the midterm go?": a number or Skip. Then what was said and what came, which can still be changed. */
function ScoreRow({ name, exam, color, line, onScore }: { name: string; exam: string; color: string; line: string; onScore: (n: number | null) => Promise<void> }) {
  const [v, setV] = useState("");
  const [note, setNote] = useState("");
  const [again, setAgain] = useState(false);
  /** "45/50" is shown as what it comes to before it is kept */
  const [check, setCheck] = useState(false);
  const read = readScore(v);
  const give = (x: number | null) =>
    void onScore(x)
      .then(() => (setAgain(false), setCheck(false)))
      .catch((e: Error) => (setNote(e.message), setCheck(false)));
  const open = !line || again;
  return (
    <div className="hb-td-score">
      <span className="hb-kicker">
        <i className="hb-td-dot" style={{ background: color }} aria-hidden="true" />
        {name.toUpperCase()}
      </span>
      {!open ? (
        <div className="hb-td-said">
          <h2 role="status">{line}</h2>
          <button className="hb-link" onClick={() => setAgain(true)}>
            {v ? "Change" : "Add a score"}
          </button>
        </div>
      ) : check && read?.check ? (
        <div className="hb-td-ask">
          <h2 role="status">{read.check}</h2>
          <div className="hb-row">
            <button className="hb-primary" autoFocus onClick={() => give(read.score)}>
              Yes, save it
            </button>
            <button className="hb-ghost" onClick={() => setCheck(false)}>
              Change
            </button>
          </div>
        </div>
      ) : (
        <form
          className="hb-td-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (read?.check) setCheck(true);
            else if (read) give(read.score);
            else setNote(NOT_A_SCORE);
          }}
        >
          <h2>
            <label htmlFor="hb-td-score">{askWords(exam)}</label>
          </h2>
          <div className="hb-row">
            <input id="hb-td-score" inputMode="decimal" autoComplete="off" maxLength={11} placeholder="Score" value={v} onChange={(e) => (setV(e.target.value), setNote(""))} />
            <button className="hb-primary" disabled={!v.trim()}>
              Save
            </button>
            <button type="button" className="hb-ghost" onClick={() => (again ? setAgain(false) : (setV(""), give(null)))}>
              {again ? "Cancel" : "Skip"}
            </button>
          </div>
        </form>
      )}
      {note && <p role="status">{note}</p>}
    </div>
  );
}
