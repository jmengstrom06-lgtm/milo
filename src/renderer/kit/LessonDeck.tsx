// A lesson: the sections of a study guide or an exam topic, one after the other. Each section is played by the Study Deck
// (points while he says them, a worked example, two questions); this file has what stands between them: how far he is,
// the short moment when a section is done or told another way, and the end. The place is told after every step
// (onProgress), and the next section comes from main, which made it while the student was working.

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import MathText from "../MathText";
import { sfx } from "../sfx";
import { isOver, lessonIn, LOST, nextStep, withProgress, wrongs, type LessonData } from "../../main/lessonPlace";
import { endWords, missedIn, momentOf, wentOf, whenBack } from "./lessonText";
import StudyDeck, { type LessonPart, type StudyHandle } from "./StudyDeck";
import { cleanProgress, type StudyProgress } from "./studyProgress";
import type { LibItem, StudyMode, StudySet } from "./types";

type Props = {
  data: LessonData;
  say: (t: string, opts?: { minMs?: number; full?: boolean }) => Promise<void>;
  onProgress: (p: StudyProgress | null) => void;
  /** The section is done: what comes next. (Main decides, and has it ready.) */
  onNext: () => Promise<StudyLessonReply> | void;
  onGo?: (item: LibItem) => void;
  /** Part by part: when it comes back, null when nothing will bring it. */
  comesBack?: () => Promise<(number | null)[]>;
  onMore?: (request: string, mode: StudyMode) => void;
  onOver?: () => void;
  onClose?: () => void;
  another?: LessonPart["another"];
  add?: LessonPart["add"];
  growing?: boolean;
};
/** A moment stands long enough to be read. */
const MOMENT_MS = 1500;
const pause = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

const LessonDeck = forwardRef<StudyHandle, Props>(function LessonDeck({ data, say, onProgress, onNext, onGo, onMore, onOver, onClose, comesBack, another, add, growing }, ref) {
  const { course, set } = data;
  const at = course.sections[course.i];
  const over = isOver(course);
  /** How the section on screen ended. (It may have ended before Milo was closed, with the last answer or the second miss:
   *  then it goes on from there, and nothing answered is asked again.) */
  const [ended, setEnded] = useState<StudyProgress | null>(() => {
    const p = over ? null : data.progress;
    const lost = at.retaught < 1 && wrongs({ ...at, progress: p }) >= LOST;
    return p && (p.finished || lost || nextStep(withProgress(data, p).course).step !== "stay") ? { ...p, finished: true } : null;
  });
  const deck = useRef<StudyHandle>(null);
  useImperativeHandle(ref, () => ({
    awaiting: () => deck.current?.awaiting() ?? false,
    answer: (t) => deck.current?.answer(t),
    next: () => deck.current?.next(),
    goOn: () => deck.current?.goOn?.(),
    offers: () => deck.current?.offers?.() ?? false,
    hint: () => deck.current?.hint(),
    show: () => deck.current?.show(),
    replay: () => deck.current?.replay(),
    more: () => deck.current?.more(),
    easier: () => deck.current?.show(),
    harder: () => deck.current?.next(),
  }));
  if (over) return <End data={data} say={say} comesBack={comesBack} onMore={onMore} onOver={onOver} onClose={onClose} />;
  const now = ended ? withProgress(data, ended) : data;
  return (
    <div className="ls">
      <Head data={now} onOver={onOver} />
      {ended ? (
        <Moment
          data={now}
          say={say}
          onNext={() => {
            if (!data.progress?.finished) onProgress(ended); // (first, so that main knows it has ended)
            return onNext();
          }}
          onGo={onGo}
        />
      ) : (
        <StudyDeck
          ref={deck}
          set={set as StudySet}
          mode="learn"
          say={say}
          onMore={(r, m) => onMore?.(r, m)}
          growing={growing}
          progress={cleanProgress(data.progress, set.items.length, !!set.lesson?.points.length)}
          onProgress={(p) => {
            onProgress(p);
            if (p?.finished) setEnded(p);
          }}
          lesson={{ retaught: at.retaught, another: another ?? (async () => null), add: add ?? (() => {}) }}
        />
      )}
    </div>
  );
});

/** Where he is: a thin line of sections, and this one's name. */
function Head({ data, onOver }: { data: LessonData; onOver?: () => void }) {
  const { sections, i } = data.course;
  const [ask, setAsk] = useState(false);
  const begun = i > 0 || !!data.progress;
  return (
    <div className="ls-head">
      {sections.length > 1 && (
        <ol className="ls-line" aria-label={`Part ${i + 1} of ${sections.length}`}>
          {sections.map((s, k) => {
            const done = s.status === "done";
            return <li key={s.key} className={done ? `ls-seg ls-seg--${wentOf(s) === "shaky" ? "shaky" : "done"}` : k === i ? "ls-seg ls-seg--now" : "ls-seg"} title={`${s.title}${done ? ", done" : k === i ? ", you are here" : ""}`} />;
          })}
        </ol>
      )}
      <div className="ls-where">
        {ask ? (
          <>
            <span className="ls-title">Start this lesson over?</span>
            <button className="em-quiet" onClick={() => onOver?.()}>Start over</button>
            <button className="em-quiet" onClick={() => setAsk(false)}>Keep my place</button>
          </>
        ) : (
          <>
            <span className="ls-title">
              {sections.length > 1 && <em>{i + 1} of {sections.length}</em>}
              {sections[i].title}
            </span>
            {begun && onOver && <button className="em-quiet" onClick={() => setAsk(true)}>Start over</button>}
          </>
        )}
      </div>
    </div>
  );
}

/** Between two sections: how this one went, in a line, and then the next one opens by itself. */
function Moment({ data, say, onNext, onGo }: { data: LessonData; say: Props["say"]; onNext: Props["onNext"]; onGo: Props["onGo"] }) {
  const { course } = data;
  const [step] = useState(() => nextStep(course));
  const m = momentOf(course, step);
  const last = step.step === "finished";
  const [late, setLate] = useState(false);
  const [error, setError] = useState("");
  const here = useRef(true);
  const busy = useRef(false);
  const go = async (first: boolean) => {
    if (busy.current) return;
    busy.current = true;
    setError("");
    const coming = Promise.resolve(onNext()).catch(() => null);
    if (first && step.step !== "stay") {
      if (m.good) sfx.success();
      await Promise.all([say(m.say, { full: true }), pause(MOMENT_MS)]);
    }
    const r = await (setLate(true), coming);
    busy.current = false;
    if (!here.current || r === undefined) return;
    if (r?.ok) onGo?.(r.item);
    else setError(r?.text ?? "I couldn't get that ready just now. Your place is kept. Try again.");
  };
  useEffect(() => {
    here.current = true;
    void go(true);
    return () => void (here.current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const missed = step.step === "again" ? missedIn(course.sections[course.i]) : [];
  return (
    <div className="ls-moment">
      <div className={`ls-mark ${m.good ? "ls-mark--good" : ""}`} aria-hidden>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          {m.good ? <path d="M5 12.5l4.5 4.5L19 7.5" /> : step.step === "again" ? <path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7M19.5 3.5v4.2h-4.2" /> : <path d="M5 12h13M12.5 6.5L18 12l-5.5 5.5" />}
        </svg>
      </div>
      <h3 role="status">{step.step === "stay" ? "One moment." : m.say}</h3>
      {error ? (
        <>
          <p>{error}</p>
          <button className="kit-btn kit-btn--primary" onClick={() => void go(false)}>Try again</button>
        </>
      ) : late && !last ? (
        <p className="ls-wait"><span className="rp-spin" />{step.step === "again" ? "Finding a different example" : step.step === "stay" ? "Getting your questions ready" : "Getting the next part ready"}</p>
      ) : (
        <p>{m.next}</p>
      )}
      {missed.length > 0 && (
        <ul className="ls-missed" aria-label="What you missed">
          {missed.map((x) => (
            <li key={x.prompt}>
              <MathText text={x.prompt} />
              <div><MathText text={x.answer} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The end: what is strong, and what comes back when (the review dates of the answers). */
function End({ data, say, comesBack, onMore, onOver, onClose }: { data: LessonData; say: Props["say"]; comesBack: Props["comesBack"]; onMore: Props["onMore"]; onOver: Props["onOver"]; onClose: Props["onClose"] }) {
  const { course } = data;
  const [back, setBack] = useState<{ all: string; of: string[] } | null>(null);
  const told = useRef(false);
  const went = course.sections.map(wentOf);
  useEffect(() => {
    void (comesBack?.() ?? Promise.resolve([])).catch(() => [] as (number | null)[]).then((due) => {
      const now = Date.now();
      // (what he says is about the parts that were hard, when there are any: one day, true for all of them)
      const about = course.sections.flatMap((_, k) => (!went.includes("shaky") || went[k] === "shaky" ? [due[k] ?? null] : []));
      const days = new Set(about.map((d) => (d ? whenBack(d, now) : "")));
      const all = days.size === 1 ? [...days][0] : "";
      setBack({ all, of: course.sections.map((_, k) => (due[k] ? whenBack(due[k]!, now) : "")) });
      if (told.current) return;
      told.current = true;
      sfx.success();
      void say(endWords(course, all), { full: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const each = course.from.kind === "guide"; // (the parts of one topic come back together)
  const weak = course.sections.filter((_, k) => went[k] === "shaky").map((s) => s.title);
  const one = course.from.title;
  return (
    <div className="ls ls-end">
      <h3>You finished it</h3>
      <ul className="ls-went">
        {course.sections.map((s, k) => (
          <li key={s.key} className={`ls-went--${went[k]}`}>
            <i aria-hidden />
            <span className="ls-went__t" title={s.title}>{s.title}</span>
            <span className="ls-went__how">
              {went[k] === "strong" ? "Strong" : went[k] === "shaky" ? "Worth another look" : "No questions answered"}
              {each && back?.of[k] ? <em>back {back.of[k]}</em> : back && went[k] === "shaky" && <em>Do this one again soon</em>}
            </span>
          </li>
        ))}
      </ul>
      {!each && back?.all && <p className="em-line">I'll bring {one} back {/^(today|tomorrow)$/.test(back.all) ? back.all : `on ${back.all}`}, so it stays.</p>}
      <div className="sd-actions">
        <button className="kit-btn kit-btn--primary" onClick={() => onMore?.(`practice problems: ${each && weak.length ? weak.join(", ") : one}`, "practice")}>{weak.length ? "Practice what was hard" : "Practice it"}</button>
        {onClose && <button className="kit-btn" onClick={onClose}>Back to Study</button>}
        {onOver && <button className="kit-btn" onClick={onOver}>Start over</button>}
      </div>
    </div>
  );
}

export { lessonIn };
export default LessonDeck;
