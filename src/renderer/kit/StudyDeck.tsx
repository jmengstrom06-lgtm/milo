// Study Deck: Milo's tutor.
//  - learn:    a mini-lesson first, then a worked example, then problems for you
//  - worked:   he solves it step by step (written as he says it), with a graph when it helps
//  - practice: you answer (typed or out loud, with or without your work); he checks it and adapts
//  - cards:    flashcards
//  - test:     timed, silent until the end, then a full breakdown
// Remembers every skill you practice (mastery bars), and serves your weak spots back.
// Every item from a class's files says which page it is from (Receipt.tsx); the page opens once you answered.
// Tells the Kit where you are after every step (onProgress), so a set you left opens where you left it.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import MathText, { speakMath, stripMath } from "../MathText";
import { sfx } from "../sfx";
import { topicKey } from "../../main/topicKey";
import Graph from "./Graph";
import Receipt, { allGeneral, SetLine } from "./Receipt";
import { resumeLine, type StudyProgress, type StudyResult } from "./studyProgress";
import type { StudyItem, StudyMode, StudySet } from "./types";

export type StudyHandle = {
  awaiting: () => boolean;
  answer: (text: string) => void;
  next: () => void;
  hint: () => void;
  show: () => void;
  replay: () => void;
  more: () => void;
  easier: () => void;
  harder: () => void;
};

type Phase = "lesson" | "intro" | "ask" | "checking" | "right" | "wrong" | "solving" | "solved";
const SECS_PER_TEST_Q = 150;
const CLOCK_SAVE_MS = 15_000;

type Props = {
  set: StudySet;
  mode: StudyMode;
  say: (t: string, opts?: { minMs?: number }) => Promise<void>;
  onMore: (request: string, mode: StudyMode) => void;
  /** Where the student left this set (through cleanProgress). Read once, when the deck opens. */
  progress?: StudyProgress | null;
  onProgress?: (p: StudyProgress | null) => void;
  /** More questions for this set are still being checked. They are added to it: it never gets shorter. */
  growing?: boolean;
};

/** "Start over" is a new deck from nothing: every answer, timer, sentence and check of the old one goes with it. */
const StudyDeck = forwardRef<StudyHandle, Props>(function StudyDeck({ progress, ...p }, ref) {
  const [start, setStart] = useState(progress ?? null);
  const [take, setTake] = useState(0);
  const startOver = () => {
    p.onProgress?.(null);
    setStart(null);
    setTake((n) => n + 1);
  };
  return <Deck key={take} ref={ref} {...p} start={start} onStartOver={startOver} />;
});

const Deck = forwardRef<StudyHandle, Omit<Props, "progress"> & { start: StudyProgress | null; onStartOver: () => void }>(function Deck({ set, mode, say, onMore, onProgress, growing, start, onStartOver }, ref) {
  const hasLesson = mode === "learn" && !!set.lesson?.points?.length;
  const heard = hasLesson && start && start.lesson > 0 ? Math.min(start.lesson, set.lesson!.points.length) : 0;
  const [i, setI] = useState(start?.i ?? 0);
  const [phase, setPhase] = useState<Phase>(hasLesson && (!start || heard > 0) ? "lesson" : "intro");
  const [lessonShown, setLessonShown] = useState(heard);
  const [shown, setShown] = useState(0);
  const [typed, setTyped] = useState("");
  const [work, setWork] = useState("");
  const [showWork, setShowWork] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [hintOn, setHintOn] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [results, setResults] = useState<StudyResult[]>(start?.results ?? []);
  const [streak, setStreak] = useState(0);
  const [finished, setFinished] = useState(start?.finished ?? false);
  const [mastery, setMastery] = useState<Awaited<ReturnType<typeof window.milo.kit.mastery>>>({});
  const [left, setLeft] = useState(Math.min(start?.left ?? Infinity, SECS_PER_TEST_Q * set.items.length));
  const [review, setReview] = useState<number | null>(null);
  const run = useRef(0);
  const item: StudyItem | undefined = set.items[i];
  const isCards = mode === "cards" || item?.kind === "card";
  const isTest = mode === "test";
  /** Learn: the worked example. A class set says which one that is (or that it has none); before that it was the first. */
  const example = mode !== "learn" ? -1 : set.items.some((x) => x.worked !== undefined) ? set.items.findIndex((x) => x.worked) : 0;
  const solvesItself = mode === "worked" || i === example;
  const inGeneral = allGeneral(set);
  /** Where the set's note stands. In one that opened early it comes at the end: on the student's next page then (the last
   *  page when there is no other), so the question he is reading doesn't jump. */
  const noteOn = useRef(growing ? -1 : 0);
  if (noteOn.current < 0 && set.note && !growing) noteOn.current = i + 1;
  const score = results.filter((r) => r?.correct).length;
  /** The question this deck was reopened on: it is not announced again. */
  const reopenedOn = start && !heard ? start.i : null;
  const resume = phase === "lesson" || (start && start.i > 0 && i === start.i) ? resumeLine(start, set.items.length) : null;

  // ---- where the student is. A ref, not the state: an answer and the move to the next question are one step, told
  // once, with the newest of both.
  const spot = useRef<StudyProgress>({ i, lesson: phase === "lesson" ? heard : -1, results, left: isTest ? left : null, finished, at: 0 });
  const telling = useRef(false);
  const toldAt = useRef(Date.now());
  const keep = (change: Partial<StudyProgress>) => {
    spot.current = { ...spot.current, ...change, at: Date.now() };
    toldAt.current = Date.now();
    if (telling.current) return;
    telling.current = true;
    queueMicrotask(() => {
      telling.current = false;
      onProgress?.(spot.current);
    });
  };

  const refreshMastery = () => window.milo.kit.mastery().then(setMastery).catch(() => {});
  useEffect(() => {
    refreshMastery();
  }, []);

  // closing the Study app stops the lesson mid-sentence (no more lines after it's gone), and an answer still being
  // checked no longer moves anything: the set may be open again by then
  const closed = useRef(0);
  useEffect(
    () => () => {
      run.current++;
      closed.current++;
    },
    []
  );

  // ---- the mini-lesson (learn mode)
  useEffect(() => {
    if (!hasLesson || phase !== "lesson") return;
    const id = ++run.current;
    (async () => {
      if (set.say && !heard) await say(set.say);
      for (let k = heard; k < set.lesson!.points.length; k++) {
        if (run.current !== id) return;
        setLessonShown(k + 1);
        keep({ lesson: k + 1 });
        sfx.tick();
        await say(set.lesson!.points[k].say, { minMs: 1100 });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [set]);
  const endLesson = () => {
    run.current++;
    keep({ lesson: -1 });
    setPhase("intro");
  };

  // ---- walk through a solution: each step is written while Milo says it
  const solve = async () => {
    if (!item) return;
    const id = ++run.current;
    setPhase("solving");
    setShown(0);
    for (let k = 0; k < item.steps.length; k++) {
      if (run.current !== id) return;
      setShown(k + 1);
      sfx.tick();
      await say(item.steps[k].say, { minMs: 900 });
    }
    if (run.current !== id) return;
    setPhase("solved");
    sfx.success();
  };

  // ---- each new item
  const lessonDone = phase !== "lesson";
  useEffect(() => {
    if (!item || !lessonDone || finished) return;
    const id = ++run.current;
    const quiet = i === reopenedOn;
    setShown(0);
    setTyped("");
    setWork("");
    setFeedback("");
    setHintOn(false);
    setFlipped(false);
    if (isCards) return setPhase("ask");
    if (solvesItself) {
      (async () => {
        setPhase("intro");
        if (!quiet) await say(hasLesson && i === 0 ? "Here's an example." : i === 0 && set.say ? set.say : "Here's the next one.");
        if (run.current === id) solve();
      })();
    } else {
      setPhase("ask");
      if (quiet) return;
      if (i === 0 && set.say && !hasLesson) say(set.say);
      else if (mode === "learn" && i === example + 1) say("Your turn.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, set, lessonDone]);

  // ---- test clock
  useEffect(() => {
    if (!isTest || finished) return;
    const t = window.setInterval(() => {
      const s = Math.max(0, (spot.current.left ?? 0) - 1);
      spot.current = { ...spot.current, left: s };
      setLeft(s);
      // the clock alone is told every 15 s, and not before anything was done (there is nothing to pick up yet)
      if (s && Date.now() - toldAt.current >= CLOCK_SAVE_MS && (spot.current.i > 0 || spot.current.results.some(Boolean))) keep({});
    }, 1000);
    return () => window.clearInterval(t);
  }, [isTest, finished]);
  useEffect(() => {
    if (isTest && left === 0 && !finished) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  const record = (k: number, r: StudyResult) => {
    const y = [...spot.current.results];
    while (y.length < k) y.push(null); // no gaps: a question that was passed by has no answer
    y[k] = r;
    setResults(y);
    keep({ results: y });
  };

  const check = async (answer: string) => {
    if (!item || !answer.trim() || phase === "checking") return;
    setPhase("checking");
    const student = showWork && work.trim() ? `My work:\n${work.trim()}\nFinal answer: ${answer}` : answer;
    const open = closed.current;
    const r = await window.milo.kit.check({ id: item.id, prompt: item.prompt, answer: item.answer, skill: item.skill }, student);
    if (closed.current !== open) return;
    const here = spot.current.i === i && !spot.current.finished; // or they went on ("next", Skip) while it was checked
    if (!r.ok) {
      if (!here) return;
      setFeedback(r.text);
      setPhase("ask");
      return;
    }
    record(i, { correct: r.data.correct, answer, feedback: r.data.feedback });
    refreshMastery();
    if (!here) return;
    if (isTest) {
      sfx.tick(); // tests stay quiet: straight on to the next one
      return next();
    }
    setFeedback(r.data.feedback);
    if (r.data.correct) {
      const s = streak + 1;
      setStreak(s);
      setPhase("right");
      sfx.success();
      await say(s === 3 ? `${r.data.feedback} That's three in a row. Want harder ones?` : r.data.feedback);
    } else {
      setStreak(0);
      setPhase("wrong");
      sfx.alert();
      await say(r.data.feedback);
    }
  };

  const finish = () => {
    run.current++;
    ended.current = set.items.length;
    keep({ finished: true, of: set.items.length });
    setFinished(true);
    refreshMastery();
  };
  // Announce the score once the last answer has landed (not again when a finished set is reopened).
  useEffect(() => {
    if (!finished || start?.finished || mode === "worked") return;
    const total = results.filter(Boolean).length;
    say(total ? `You got ${score} of ${total}.` : "That's the set.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);
  const next = () => {
    run.current++;
    if (i + 1 < set.items.length) {
      keep({ i: i + 1 });
      setI(i + 1);
    } else finish();
  };
  /** Questions that came after the student was through all there were (the set was still being made). */
  const ended = useRef(set.items.length);
  const added = finished ? set.items.length - ended.current : 0;
  const goOn = () => {
    const k = ended.current;
    keep({ i: k, finished: false, of: undefined });
    setFinished(false);
    setI(k);
  };
  const markCard = (gotIt: boolean) => {
    if (!item) return;
    window.milo.kit.mark(item.skill, gotIt, item.id);
    record(i, { correct: gotIt, answer: "", feedback: "" });
    next();
  };
  const easier = () => item && onMore(`easier problems on: ${item.skill} (like: ${stripMath(item.prompt)})`, "practice");
  const harder = () => item && onMore(`harder problems on: ${item.skill} (like: ${stripMath(item.prompt)})`, "practice");

  useImperativeHandle(ref, () => ({
    awaiting: () => !finished && !isCards && phase === "ask",
    answer: (t) => (isCards ? setFlipped(true) : check(t)),
    next: () => (phase === "lesson" ? endLesson() : next()),
    hint: () => {
      setHintOn(true);
      if (item?.hint) say(speakMath(item.hint));
    },
    show: () => (isCards ? setFlipped(true) : solve()),
    replay: () => solve(),
    more: () => onMore(`more like: ${item ? stripMath(item.prompt) : set.title}`, mode === "worked" || mode === "learn" ? "practice" : mode),
    easier,
    harder,
  }));

  /** How well they know a skill, in percent (null: never practiced). */
  const known = (skill: string): number | null => {
    const k = topicKey(skill);
    const m = Object.prototype.hasOwnProperty.call(mastery, k) ? mastery[k] : null; // (a skill can be called "constructor")
    if (!m || !(m.right + m.wrong)) return null;
    return Math.round((m.mastery ?? m.right / (m.right + m.wrong)) * 100);
  };
  const resumeRow = resume && (
    <span className="sd-resume">
      {resume}
      <button className="sd-resume__btn" onClick={onStartOver}>Start over</button>
    </span>
  );

  // ---------------------------------------------------------------- results
  if (finished) {
    const total = results.filter(Boolean).length;
    const skills = [...new Set(set.items.map((x) => x.skill))];
    const missed = [...new Set(set.items.filter((_, k) => results[k] && !results[k]!.correct).map((x) => x.skill))];
    return (
      <div className="sd-done">
        <div className="sd-score">
          {total ? (
            <>
              <b>{score}</b>
              <span>/ {total}</span>
            </>
          ) : (
            <b>Done</b>
          )}
        </div>
        <div className="sd-mastery">
          {skills.map((sk) => {
            const kn = known(sk);
            const pct = kn ?? 0;
            return (
              <div key={sk} className="sd-mrow">
                <span className="sd-mname">{sk}</span>
                <span className="sd-mbar">
                  <i style={{ width: `${pct}%` }} className={pct >= 80 ? "sd-mbar--good" : pct >= 50 ? "sd-mbar--ok" : "sd-mbar--low"} />
                </span>
                <span className="sd-mpct">{kn !== null ? `${pct}%` : "–"}</span>
              </div>
            );
          })}
        </div>
        {(isTest || noteOn.current > i) && <SetLine set={set} />}
        {isTest && (
          <div className="sd-review">
            {set.items.map((it, k) => (
              <div key={it.id} className={`sd-rq ${results[k]?.correct ? "sd-rq--right" : "sd-rq--wrong"}`}>
                <button className="sd-rq__q" aria-expanded={review === k} onClick={() => setReview(review === k ? null : k)}>
                  <span className="sd-rq__n">{k + 1}</span>
                  <span className="sd-rq__p">
                    <MathText text={it.prompt.length > 110 ? it.prompt.slice(0, 107) + "…" : it.prompt} />
                    {review === k && (
                      <span className="sd-rq__more">
                        <span>
                          You said: {results[k]?.answer || "(skipped)"} · Answer: <MathText text={it.answer} />
                        </span>
                        {it.steps.map((s, j) => (
                          <span key={j} className="sd-rq__step">
                            <MathText text={s.write} />
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </button>
                <Receipt item={it} classId={set.classId} answered inGeneral={inGeneral} />
              </div>
            ))}
          </div>
        )}
        {set.note && set.id?.startsWith("today-") && !added && <div className="sd-note">{set.note}</div>}
        {growing && !added && <div className="sd-coming">More questions are coming</div>}
        <div className="sd-actions">
          {added > 0 && <button className="kit-btn kit-btn--primary" onClick={goOn}>{added} more {added === 1 ? "is" : "are"} ready</button>}
          {missed.length > 0 && <button className={`kit-btn ${added > 0 ? "" : "kit-btn--primary"}`} onClick={() => onMore(`practice: ${missed.join(", ")}`, "practice")}>Practice what I missed</button>}
          <button className="kit-btn" onClick={() => onMore(set.title, "practice")}>More problems</button>
          {!isTest && <button className="kit-btn" onClick={() => onMore(set.title, "test")}>Practice test</button>}
          <button className="kit-btn" onClick={() => onMore(set.title, "cards")}>Flashcards</button>
          <button className="kit-btn" onClick={onStartOver}>Start over</button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- the mini-lesson
  if (phase === "lesson" && set.lesson) {
    return (
      <div className="sd">
        {resumeRow && <div className="sd-progress">{resumeRow}</div>}
        <SetLine set={set} />
        <div className="sd-lesson">
          {set.lesson.points.slice(0, lessonShown).map((pt, k) => (
            <div key={k} className="sd-point">
              <MathText text={pt.write || pt.say} />
              <Receipt item={pt} classId={set.classId} answered inGeneral={inGeneral && !pt.src && (pt.checked === "none") === (set.items[0].checked === "none")} />
            </div>
          ))}
        </div>
        <div className="sd-actions">
          <button className="kit-btn kit-btn--primary" onClick={endLesson}>
            {example < 0 ? (lessonShown >= set.lesson.points.length ? "Let me try" : "Skip to the questions") : lessonShown >= set.lesson.points.length ? "Show me an example" : "Skip to the example"}
          </button>
        </div>
      </div>
    );
  }
  if (!item) return null;

  const mpct = known(item.skill);
  /** The answer is out: the page behind it may open now. (In a test, not before the end.) */
  const seen = !isTest && (isCards ? flipped : solvesItself || !["ask", "checking"].includes(phase));
  const showGraph = !!item.graph && !isCards && !isTest && (shown > 0 || phase === "right" || phase === "wrong" || phase === "solved");

  return (
    <div className="sd">
      <div className={`sd-progress ${resumeRow ? "sd-progress--resume" : ""} ${set.items.length > 16 ? "sd-progress--many" : ""}`}>
        {set.items.map((_, k) => (
          <span
            key={k}
            className={`sd-dot ${k === i ? "sd-dot--on" : ""} ${!isTest && results[k]?.correct === true ? "sd-dot--right" : !isTest && results[k]?.correct === false ? "sd-dot--wrong" : isTest && results[k] ? "sd-dot--done" : ""}`}
          />
        ))}
        {growing && <span className="sd-dots-more" title="More questions are coming"><i /><i /><i /></span>}
        {resumeRow}
        {isTest ? (
          <span className={`sd-clock ${left < 60 ? "sd-clock--low" : ""}`}>
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          </span>
        ) : resumeRow ? null : (
          <span className="sd-skill">
            {item.skill}
            {mpct !== null && <em> · {mpct}%</em>}
          </span>
        )}
      </div>

      {(i === 0 || i === start?.i || i === noteOn.current) && !hasLesson && <SetLine set={set} note={i === noteOn.current || i === start?.i ? set.note : ""} />}

      {isCards ? (
        <div className={`sd-card ${flipped ? "sd-card--flipped" : ""}`} onClick={() => setFlipped(true)}>
          <div className="sd-card__face sd-card__front">
            <MathText text={item.prompt} />
            {!flipped && <span className="sd-card__tap">Tap or say "flip"</span>}
          </div>
          <div className="sd-card__face sd-card__back">
            <MathText text={item.answer} />
          </div>
        </div>
      ) : (
        <div className="sd-problem">
          <MathText text={item.prompt} />
        </div>
      )}
      <Receipt key={item.id} item={item} classId={set.classId} answered={seen} inGeneral={inGeneral} wait={isTest ? "I'll show you the page when the test is over" : undefined} />

      {showGraph && (
        <div className="sd-graph">
          <Graph spec={item.graph!} />
        </div>
      )}

      {shown > 0 && (
        <ol className="sd-steps">
          {item.steps.slice(0, shown).map((s, k) => (
            <li key={k} className="sd-step">
              <MathText text={s.write} />
            </li>
          ))}
        </ol>
      )}
      {phase === "solved" && (
        <div className="sd-answer">
          <span className="sd-answer__label">Answer</span>
          <MathText text={item.answer} />
        </div>
      )}

      {hintOn && item.hint && phase === "ask" && (
        <div className="sd-hint">
          <MathText text={item.hint} />
        </div>
      )}
      {feedback && !isTest && (phase === "right" || phase === "wrong" || phase === "ask") && <div className={`sd-feedback sd-feedback--${phase}`}>{feedback}</div>}

      {showWork && (phase === "ask" || phase === "checking") && (
        <textarea className="sd-work" value={work} onChange={(e) => setWork(e.target.value)} placeholder={"Your work, one step per line:\nz = (78 - 70) / 5 = 1.6\n…"} />
      )}

      <div className="sd-actions">
        {isCards ? (
          flipped ? (
            <>
              <button className="kit-btn" onClick={() => markCard(false)}>Missed it</button>
              <button className="kit-btn kit-btn--primary" onClick={() => markCard(true)}>Got it</button>
            </>
          ) : (
            <button className="kit-btn kit-btn--primary" onClick={() => setFlipped(true)}>Flip</button>
          )
        ) : phase === "ask" || phase === "checking" ? (
          <>
            <form
              className="sd-input"
              onSubmit={(e) => {
                e.preventDefault();
                check(typed);
              }}
            >
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Your answer (or just say it)" disabled={phase === "checking"} />
              <button className="kit-btn kit-btn--primary" disabled={!typed.trim() || phase === "checking"}>
                {phase === "checking" ? "Checking…" : isTest ? "Submit" : "Check"}
              </button>
            </form>
            {!isTest && <button className={`kit-btn ${showWork ? "kit-btn--on" : ""}`} onClick={() => setShowWork((v) => !v)}>Show my work</button>}
            {!isTest && <button className="kit-btn" onClick={() => setHintOn(true)}>Hint</button>}
            {!isTest && <button className="kit-btn" onClick={solve}>Show me</button>}
            {isTest && (
              <button className="kit-btn" onClick={() => { record(i, { correct: false, answer: "", feedback: "" }); next(); }}>
                Skip
              </button>
            )}
          </>
        ) : phase === "solving" || phase === "intro" ? (
          <button className="kit-btn" onClick={() => { run.current++; setShown(item.steps.length); setPhase("solved"); }}>
            Skip ahead
          </button>
        ) : (
          <>
            {phase === "wrong" && <button className="kit-btn" onClick={() => { setFeedback(""); setTyped(""); setPhase("ask"); }}>Try again</button>}
            {phase === "wrong" && <button className="kit-btn" onClick={easier}>Easier one</button>}
            {(phase === "wrong" || phase === "right") && <button className="kit-btn" onClick={solve}>See the steps</button>}
            {phase === "solved" && <button className="kit-btn" onClick={solve}>Replay</button>}
            {phase === "right" && streak >= 3 ? (
              <button className="kit-btn" onClick={harder}>Harder ones</button>
            ) : (
              <button className="kit-btn" onClick={() => onMore(`more like: ${stripMath(item.prompt)}`, "practice")}>Try one like this</button>
            )}
            <button className="kit-btn kit-btn--primary" onClick={next}>{i + 1 < set.items.length ? "Next" : "Finish"}</button>
          </>
        )}
      </div>
    </div>
  );
});

export default StudyDeck;
