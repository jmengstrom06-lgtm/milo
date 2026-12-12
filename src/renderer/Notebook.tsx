import { forwardRef, useImperativeHandle, useState } from "react";
import MathText, { stripMath } from "./MathText";
import { gradeFlow } from "../main/lessonParts";

type Props = {
  lesson: MiloLesson;
  /** the problem's parts (A, B, C): a heading per part, and in do mode each part's answer under its work */
  plan?: MiloPlan | null;
  mode: MiloMode;
  revealed: number;
  finished: boolean;
  style: React.CSSProperties;
  hover: (on: boolean) => void;
  onSkip: () => void;
  onClose: () => void;
  onSwitchMode: (m: MiloMode) => void;
  /** how.not_an_answer: the grader said it was not an answer (nothing graded); how.graded false: not a grade at all;
   *  how.typed: the answer was typed here (not said) */
  onFeedback: (text: string, correct: boolean, how?: { not_an_answer?: boolean; graded?: boolean; typed?: boolean }) => void;
  /** How a check sounds while it runs (lessonParts.gradeFlow, W2 round 4): his lines, his look, and alive() taken when
   *  the check starts, which says whether that lesson is still the one up. */
  grading?: { say: (text: string) => unknown; mood: (m: string) => void; alive: () => () => boolean };
  onMic: () => void;
  listening: boolean;
};

export type NotebookHandle = {
  showAnswer: () => void;
  copy: () => void;
  practice: () => void;
  check: (answer: string) => void;
};

const MODE_LABEL: Record<MiloMode, string> = { teach: "Teach me", help: "Hint", do: "Do it for me" };

const Notebook = forwardRef<NotebookHandle, Props>(function Notebook(p, ref) {
  const { lesson, mode, revealed, finished } = p;
  const [answer, setAnswer] = useState("");
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; correct: boolean } | null>(null);
  const [showAnswer, setShowAnswer] = useState(mode === "do");
  const [practice, setPractice] = useState<{ question: string; answer: string }[] | null>(null);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [openPractice, setOpenPractice] = useState<Record<number, boolean>>({});
  const [copied, setCopied] = useState(false);

  const check = async (spoken?: string) => {
    const a = (spoken ?? answer).trim();
    if (!a || checking) return;
    if (spoken) setAnswer(spoken);
    const typed = spoken === undefined; // (typed in the box here, not said)
    // (thinking at once, a short line at ~2 s, a spoken give-up at ~8 s, and never stuck "checking"; a grade that
    // comes back after the lesson changed is dropped)
    const g = p.grading;
    const r = await gradeFlow(() => window.milo.check(lesson, a), {
      say: g?.say ?? (() => undefined),
      mood: g?.mood ?? (() => undefined),
      checking: setChecking,
      alive: g ? g.alive() : () => true,
    });
    if (!r) return; // (gave up or the lesson changed: gradeFlow already said what was needed)
    if (!r.ok) {
      setFeedback({ text: r.text, correct: false });
      return p.onFeedback(r.text, false, { graded: false }); // (the check failed: nothing was graded)
    }
    if (r.data.not_an_answer) {
      // the grader (the AI judge) heard no answer in it: nothing graded, nothing shown (W2 round 3)
      if (spoken) setAnswer("");
      return p.onFeedback(r.data.feedback ?? "", false, { not_an_answer: true, typed });
    }
    setFeedback({ text: r.data.feedback, correct: r.data.correct });
    if (r.data.correct) setShowAnswer(true);
    p.onFeedback(r.data.feedback, r.data.correct, { typed });
  };

  const loadPractice = async () => {
    if (practiceBusy) return;
    setPracticeBusy(true);
    const r = await window.milo.practice(lesson);
    setPracticeBusy(false);
    if (r.ok) setPractice(r.data.problems);
    else p.onFeedback(r.text, false, { graded: false });
  };

  const copy = () => {
    window.milo.copy(stripMath(lesson.answer));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  useImperativeHandle(ref, () => ({
    showAnswer: () => setShowAnswer(true),
    copy: () => {
      setShowAnswer(true);
      copy();
    },
    practice: () => loadPractice(),
    check: (a: string) => check(a),
  }));

  return (
    <div
      className="notebook"
      style={p.style}
      onMouseEnter={() => p.hover(true)} onMouseMove={() => p.hover(true)}
      onMouseLeave={() => p.hover(false)}
    >
      <div className="notebook__rings">
        {Array.from({ length: 9 }).map((_, i) => (
          <span key={i} />
        ))}
      </div>

      <div className="notebook__head">
        <div className="notebook__topic">{lesson.topic}</div>
        <button className={`nb-mic ${p.listening ? "nb-mic--on" : ""}`} onClick={p.onMic} title="Talk to Milo (Cmd+Shift+Space)">
          {p.listening ? "Listening…" : "Talk"}
        </button>
        <button className="nb-x" onClick={p.onClose} title="Done (Esc)">
          ×
        </button>
      </div>

      <div className="notebook__modes">
        {(["teach", "help", "do"] as MiloMode[]).map((m) => (
          <button key={m} className={`nb-mode ${m === mode ? "nb-mode--on" : ""}`} onClick={() => m !== mode && p.onSwitchMode(m)}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>

      <div className="notebook__page">
        {lesson.steps.slice(0, revealed).map((s, i) => {
          const multi = !!p.plan && p.plan.parts.length > 1;
          const part = multi ? p.plan!.parts.find((q) => q.steps[0] === i) : undefined;
          const ends = multi ? p.plan!.parts.find((q) => q.steps[q.steps.length - 1] === i) : undefined;
          return (
            <div key={i}>
              {part && <div className="nb-part">Part {part.label}</div>}
              <div className="nb-step">
                <span className="nb-num">{i + 1}</span>
                <MathText className="nb-write" text={s.write} />
              </div>
              {mode === "do" && ends?.answer && (
                <div className="nb-part-answer">
                  <span>Part {ends.label} answer:</span> <MathText text={ends.answer} />
                </div>
              )}
            </div>
          );
        })}

        {!finished && (
          <button className="nb-link" onClick={p.onSkip}>
            Skip ahead
          </button>
        )}

        {finished && (
          <div className="nb-end">
            {mode === "do" && lesson.summary && <div className="nb-summary">What I did: {lesson.summary}</div>}

            {mode !== "do" && lesson.check_question && (
              <div className="nb-check">
                <MathText className="nb-q" text={lesson.check_question} />
                <form
                  className="nb-answer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    check();
                  }}
                >
                  <input
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Your answer…"
                    autoFocus
                    onKeyDown={(e) => e.key === "Escape" && p.onClose()}
                  />
                  <button type="submit" disabled={checking || !answer.trim()}>
                    {checking ? "…" : "Check"}
                  </button>
                </form>
                {feedback && (
                  <div className={`nb-feedback ${feedback.correct ? "nb-feedback--yes" : "nb-feedback--no"}`}>{feedback.text}</div>
                )}
              </div>
            )}

            {showAnswer ? (
              <div className="nb-final">
                <span>Answer:</span> <MathText text={lesson.answer} />
                <button className="nb-copy" onClick={copy}>
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            ) : (
              <button className="nb-link" onClick={() => setShowAnswer(true)}>
                Just show me the answer
              </button>
            )}

            <div className="nb-actions">
              <button className="nb-btn" onClick={loadPractice} disabled={practiceBusy}>
                {practiceBusy ? "Making some…" : "3 more like this"}
              </button>
            </div>

            {practice && (
              <ol className="nb-practice">
                {practice.map((q, i) => (
                  <li key={i}>
                    <MathText text={q.question} />
                    <button className="nb-link" onClick={() => setOpenPractice((o) => ({ ...o, [i]: !o[i] }))}>
                      {openPractice[i] ? "hide" : "answer"}
                    </button>
                    {openPractice[i] && <MathText className="nb-pans" text={q.answer} />}
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

export default Notebook;
