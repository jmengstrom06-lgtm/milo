// The Exam Map card: the first thing on the Study page when a class is on. The class's next exam, what is on it, and which
// of the student's own files hold each topic. It shows the kept map at once and looks again by itself when that is old.

import { useEffect, useRef, useState } from "react";
import type { MapFile, MapTopic, StudentSaid } from "../../main/examMap";
import { addedLine, dateLine, dayLine, dayValue, daysLeft, fileLink, gapLine, hintLine, lastCheck, mapIsOld, mentionedLine, saidLine, sourceLine } from "./examMapText";
import { estimateWords, readyWords } from "./todayText";
import type { Klass } from "./types";
import type { Estimate, Ready } from "../../main/studyPlan";

type Reply = Extract<StudyMapReply, { ok: true }>;
/** Topics shown before "Show all". */
const FIRST = 8;

export default function ExamMapCard({ cls, portal, onStudy, onTeach }: { cls: Klass; portal: string; onStudy: (topic: MapTopic) => void; onTeach?: (topic: MapTopic) => void }) {
  const [r, setR] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState(false);
  const [first, setFirst] = useState(false);
  const [read, setRead] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState(false);
  const [all, setAll] = useState(false);
  // (what comes back after the student went to another class belongs to that class, not to this card)
  const here = useRef(true);
  const show = (x: StudyMapReply): x is Reply => {
    if (!here.current) return false;
    if (x.ok) setR(x);
    else setNote(x.text);
    return x.ok;
  };
  const refresh = async () => {
    setBusy(true);
    setNote("");
    const x = await window.milo.kit.refreshStudyMap(cls.id, portal).catch(() => ({ ok: false as const, text: "I couldn't check your exam just now. Try again." }));
    if (!here.current) return;
    if (show(x)) setOffline(!!x.offline);
    if (!x.ok) setOffline(true);
    setBusy(false);
    setRead(null);
  };
  const waiting = useRef(false);
  useEffect(() => {
    here.current = true;
    void window.milo.kit.studyMap(cls.id).then((x) => {
      if (!show(x)) return;
      setFirst(x.first && x.on);
      if (!x.map || mapIsOld(x.map.at, Date.now())) void refresh();
    }).catch(() => here.current && setNote("I couldn't open your exam map. Try again."));
    // while the files are read: how far he is, and the first time the exam and its topics as soon as he has them
    const off = window.milo.kit.onStudyIndexProgress((p) => {
      if (p.classId !== cls.id || !here.current) return;
      setRead(p.done < p.total ? { done: p.done, total: p.total } : null);
      if (waiting.current) return;
      waiting.current = true;
      void window.milo.kit.studyMap(cls.id).then((x) => here.current && x.ok && x.map && setR((was) => (was?.map ? was : x))).catch(() => {}).finally(() => (waiting.current = false));
    });
    return () => {
      here.current = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cls.id]);

  const say = async (said: StudentSaid) => {
    const x = await window.milo.kit.sayStudyMap(cls.id, said).catch(() => ({ ok: false as const, text: "I couldn't keep that. Try again." }));
    if (show(x)) setNote("");
    return x.ok;
  };
  const turn = async (on: boolean) => {
    const x = await window.milo.kit.setStudyFiles(cls.id, on).catch(() => null);
    if (!x?.ok || !here.current) return;
    setFirst(false);
    show(await window.milo.kit.studyMap(cls.id));
    if (on) void refresh();
  };
  const addFile = async () => {
    const had = new Set(r?.mine.map((f) => f.key));
    const x = await window.milo.kit.addStudyFile(cls.id).catch(() => null);
    if (!x || !here.current) return;
    if (!x.ok) return setNote(x.text);
    const now = await window.milo.kit.studyMap(cls.id);
    if (!show(now)) return;
    const fresh = now.mine.filter((f) => !had.has(f.key)).map((f) => f.key);
    setNote([x.added.length ? addedLine(x.added, now.map, fresh.length ? fresh : now.mine.filter((f) => x.added.includes(f.title)).map((f) => f.key)) : "", ...x.problems.map((p) => `${p.name}: ${p.why}`)].filter(Boolean).join("\n"));
  };
  const removeFile = async (key: string) => {
    await window.milo.kit.removeStudyFile(cls.id, key).catch(() => null);
    setNote("");
    show(await window.milo.kit.studyMap(cls.id));
  };

  // how ready the student is for each topic, from the answers so far
  const [known, setKnown] = useState<{ ready: Ready[]; estimate: Estimate } | null>(null);
  useEffect(() => {
    void window.milo.kit.studyReady(cls.id).then((x) => here.current && x.ok && setKnown(x)).catch(() => {});
  }, [cls.id, r?.map]);
  const started = !!known?.ready.some((x) => x.score !== null);

  const map = r?.map ?? null;
  const exam = map?.exam ?? null;
  const reading = busy && !!r?.on;
  const unread = map?.blind === "unread";
  /** A day that Milo read somewhere and nobody said yes to yet. */
  const askDay = !!exam?.date && !map!.dayOk;
  const left = exam?.date && !askDay ? daysLeft(exam.date, Date.now()) : "";
  const status = busy ? (map && !unread ? "Checking D2L" : "") : offline && map?.at ? `From your last check, ${lastCheck(map.at, Date.now())}` : "";
  const files = (on: boolean) => <Switch on={on} label={`Use my class files for studying: ${cls.name}`} onChange={(v) => void turn(v)} />;

  const change = exam && <button className="em-quiet" onClick={() => setEdit(true)} aria-label={`Change the day or the topics of ${exam.name}`}>Change</button>;
  let body: React.ReactNode;
  if (!r || (!map && busy))
    body = (
      <>
        <div className="em-title em-title--wait">{r ? <span className="rp-shimmer">Finding your next exam</span> : <i className="em-bone" style={{ width: "38%" }} />}</div>
        <div className="em-bones" aria-hidden>
          <i className="em-bone" style={{ width: "72%" }} />
          <i className="em-bone" style={{ width: "54%" }} />
          <i className="em-bone" style={{ width: "63%" }} />
        </div>
      </>
    );
  else if (!map)
    body = (
      <>
        <div className="em-title">{portal ? "I can't reach D2L right now" : "D2L isn't connected yet"}</div>
        <p className="em-line">{portal ? "Sign in to D2L and I'll find your next exam and what's on it." : "Connect it in Milo's settings and I'll find your next exam and what's on it."}</p>
        <div className="em-acts">
          {portal && <button className="kit-btn kit-btn--primary" onClick={() => void window.milo.d2lOpenChrome(portal)}>Open D2L</button>}
          {portal && <button className="kit-btn" onClick={() => void refresh()}>Try again</button>}
        </div>
      </>
    );
  else if (!exam)
    body = (
      <>
        {map.ask === "exam" ? (
          <div className="em-title em-title--say">I don't see an exam for this class in D2L. Is there one?</div>
        ) : (
          <>
            <div className="em-title">No exams in this class</div>
            <p className="em-line">Your syllabus says there are none.</p>
          </>
        )}
        {map.ask === "exam" || edit ? <Tell what={["exam", "date"]} onSay={say} onDone={() => setEdit(false)} /> : <button className="em-quiet" onClick={() => setEdit(true)}>There is one</button>}
      </>
    );
  else {
    /** What Milo read, and one tap for all of it that is still a question. */
    const right = (line: string, yes: StudentSaid) => (
      <div className="em-source">
        <span>{line}</span>
        <span className="em-right">
          <span>Is this right?</span>
          <button className="em-yes" onClick={() => void say(yes)} aria-label={`Yes, this is right about ${exam.name}`}>Yes</button>
          {change}
        </span>
      </div>
    );
    const topics = all || map.topics.length <= FIRST + 1 ? map.topics : map.topics.slice(0, FIRST);
    const line = dateLine(askDay ? { ...exam, date: null } : exam); // (a day he only read is in the question, not above it)
    const source = sourceLine(map);
    // (the new line itself stands right below, with its question)
    const news = map.hint ? map.news.filter((n) => !/Still right\?$/.test(n)) : map.news;
    const own = map.source?.from === "student" ? map.source.quote : "";
    body = (
      <>
        <div className="em-head">
          <div className="em-title" title={exam.name}>{exam.name}</div>
          {left && <div className="em-left">{left}</div>}
        </div>
        {line && <div className="em-when">{line.split(" · ").map((x) => <span key={x}>{x}</span>)}</div>}
        {news.length > 0 && <div className="em-news">{news.map((n) => <div key={n}>{n}</div>)}</div>}
        {askDay && !source && !edit && right(dayLine(map), { dayOk: true })}
        {edit ? (
          <Tell what={["date", "covers"]} was={{ date: exam.date ? dayValue(exam.date) : "", covers: own }} onSay={say} onDone={() => setEdit(false)} />
        ) : map.ask === "date" ? (
          <div className="em-hint">
            {map.day && (
              <>
                <p className="em-line">{hintLine(map.day).who}</p>
                <blockquote className="em-quote">{hintLine(map.day).quote}</blockquote>
              </>
            )}
            <Tell ask="When is it?" what={["date"]} onSay={say} />
          </div>
        ) : map.ask === "chapters" ? (
          map.hint ? (
            <div className="em-hint">
              <p className="em-line">{hintLine(map.hint).who}</p>
              <blockquote className="em-quote">{hintLine(map.hint).quote}</blockquote>
              <Tell key={map.hint.quote} ask={map.hint.guess ? "Is this what's on it?" : "What's on it?"} what={["covers"]} guess={map.hint.guess} onSay={say} />
            </div>
          ) : (
            <Tell ask="What's on it?" what={["covers"]} onSay={say} />
          )
        ) : null}
        {topics.length > 0 && (
          <ul className="em-topics" aria-label={`What is on ${exam.name}`}>
            {topics.map((t) => (
              <TopicRow key={t.key} t={t} ready={started ? known!.ready.find((x) => x.key === t.key) : undefined} site={r.site} off={map.blind === "off"} looking={unread} busy={reading} onStudy={() => onStudy(t)} onTeach={onTeach && (() => onTeach(t))} onSkip={() => void say({ skip: [...r.skipped, t.key] })} onChoose={(uses, not) => void say({ uses: { [t.key]: uses }, not: { [t.key]: not } })} />
            ))}
          </ul>
        )}
        {topics.length < map.topics.length && <button className="em-quiet" onClick={() => setAll(true)}>Show all {map.topics.length} topics</button>}
        {known?.estimate && !edit && <p className="em-line em-guess">{estimateWords(known.estimate)}</p>}
        {source && !edit && (
          map.confirmed && !askDay ? <div className="em-source"><span>{source}</span> {change}</div> : right(source, { ...(map.confirmed ? {} : { ok: true }), ...(askDay ? { dayOk: true } : {}) })
        )}
        {!edit && !map.ask && !(unread && reading) && (
          <div className="em-foot">
            <p className="em-line">{map.blind === "off" ? "Class files are off. Turn them on to see what you have for each topic." : unread ? "I haven't read your class files yet." : gapLine(map, r.line, r.skipped.length)}</p>
            {map.blind === "off" ? files(false) : <button className="kit-btn kit-btn--sm" onClick={() => void addFile()}>Add a file</button>}
          </div>
        )}
      </>
    );
  }

  return (
    <section className="em" aria-label={`Next exam, ${cls.name}`} aria-busy={busy}>
      <div className="em-kicker">
        <span className="cls-dot" style={{ background: cls.color }} />
        <span>Next exam</span>
        <span className="em-status" role="status">{status}</span>
        {offline && map && !busy && <button className="em-quiet" onClick={() => void refresh()}>Try again</button>}
        {exam && !edit && !map!.ask && !sourceLine(map!) && !offline && !busy && change}
      </div>
      {body}
      {reading && (read || unread) && (
        <div className="em-read">
          <div className="em-bar" role="progressbar" aria-label="Reading your class files" aria-valuemin={0} aria-valuemax={read?.total ?? 1} aria-valuenow={read?.done ?? 0}><i style={{ width: `${read ? Math.max(4, (100 * read.done) / read.total) : 4}%` }} /></div>
          <span>Reading your class files{read ? `, ${read.done} of ${read.total}` : ""}</span>
        </div>
      )}
      {note && <div className="em-note" role="status">{note.split("\n").map((n) => <div key={n}>{n}</div>)}</div>}
      {r && (r.mine.length > 0 || r.skipped.length > 0) && (
        <div className="em-extra">
          {r.mine.length > 0 && <span className="em-none">You added</span>}
          {r.mine.map((f) => (
            <span key={f.key} className="em-mine">
              <span title={f.title}>{f.title}</span>
              <button onClick={() => void removeFile(f.key)} aria-label={`Take out ${f.title}`} title="Take it out">
                <Cross />
              </button>
            </span>
          ))}
          {r.skipped.length > 0 && <button className="em-quiet" onClick={() => void say({ skip: [] })}>{r.skipped.length} skipped. Put back</button>}
        </div>
      )}
      {first && r?.on && (
        <div className="em-first">
          <p className="em-line">Milo reads your class files to make this. You can turn that off.</p>
          {files(true)}
        </div>
      )}
    </section>
  );
}

/** One topic: tap it to study it, tap a file to open it. */
function TopicRow({ t, ready, site, off, looking, busy, onStudy, onTeach, onSkip, onChoose }: { t: MapTopic; ready?: Ready; site: string; off: boolean; looking: boolean; busy: boolean; onStudy: () => void; onTeach?: () => void; onSkip: () => void; /** the files the student chose for this topic, and those he took off: all of them */ onChoose: (uses: string[], not: string[]) => void }) {
  const [more, setMore] = useState(false);
  const good = t.files.filter((f) => f.pieces.length);
  const list = good.length ? good : t.files;
  const chosen = t.files.filter((f) => f.used).map((f) => f.key);
  const taken = t.not ?? [];
  const use = (key: string) => onChoose([...chosen, key], taken.filter((k) => k !== key));
  const drop = (key: string) => onChoose(chosen.filter((k) => k !== key), [...taken, key]);
  const named = looking ? [] : t.mentioned ?? [];
  const gap = !off && !looking && !t.covered;
  return (
    <li className={`em-topic ${t.covered ? "em-topic--on" : ""}`}>
      <button className="em-name" onClick={onStudy} title={saidLine(t)} aria-label={`Practice ${t.name}${off || (looking && !t.covered) ? "" : t.covered ? ", you have material for it" : `, not found in your files${t.mentioned?.length ? `. ${mentionedLine(t)}` : ""}`}${ready ? `. ${ready.score === null ? "Not started" : `${ready.score} out of 100${ready.due ? ", due today" : ""}`}` : ""}`}>
        <span className={`em-dot ${looking && busy && !t.covered ? "em-dot--wait" : ""}`} aria-hidden />
        <span className="em-name__t">{t.name}</span>
        {ready && (
          <span className="em-ready" aria-hidden>
            {ready.due && <em>due</em>}
            {ready.score !== null && <i><b style={{ width: `${Math.max(3, ready.score)}%` }} /></i>}
            <span>{readyWords(ready)}</span>
          </span>
        )}
        <svg className="em-go" viewBox="0 0 16 16" width="11" height="11" aria-hidden><path d="M5.5 2.5L11 8l-5.5 5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {(onTeach || (!off && !(looking && !busy && !list.length))) && (
        <div className="em-files">
          {off || (looking && !busy && !list.length) ? null : looking && !list.length ? (
            <i className="em-bone em-bone--file" aria-hidden />
          ) : list.length ? (
            <>
              {(more ? list : list.slice(0, 1)).map((f) => <FileName key={f.key} f={f} site={site} onDrop={looking ? undefined : () => drop(f.key)} />)}
              {!more && list.length > 1 && <button className="em-quiet" onClick={() => setMore(true)} aria-label={`Show ${list.length - 1} more files for ${t.name}`}>{list.length - 1} more</button>}
            </>
          ) : (
            <span className="em-none">Not found in your files</span>
          )}
          {(more ? named : named.slice(0, 1)).map((f, i) => (
            <span key={f.key} className="em-named">
              <span className="em-where">
                {i === 0 && <span className="em-none">{t.covered ? "Also mentioned in:" : "Mentioned in:"}</span>}
                <FileName f={{ ...f, pieces: ["-"] }} site={site} />
                {!more && named.length > 1 && <button className="em-quiet em-rest" onClick={() => setMore(true)} aria-label={`Show ${named.length - 1} more files that mention ${t.name}`}>{named.length - 1} more</button>}
              </span>
              <button className="em-use" onClick={() => use(f.key)} aria-label={`Use ${f.title} for ${t.name}`}>Use it</button>
            </span>
          ))}
          {gap && <button className="em-quiet em-skip" onClick={onSkip} aria-label={`Skip ${t.name}`}>Skip</button>}
          {onTeach && <button className={`em-teach ${gap ? "" : "em-teach--end"}`} onClick={onTeach} aria-label={`Teach me ${t.name}`}>Teach me</button>}
        </div>
      )}
    </li>
  );
}
function FileName({ f, site, onDrop }: { f: MapFile; site: string; onDrop?: () => void }) {
  const link = fileLink(f.url, site);
  const bad = !f.pieces.length;
  const what = bad ? `I can't read ${f.title}` : f.title;
  const name = link ? (
    <button className={`em-file ${bad ? "em-file--bad" : ""}`} onClick={() => window.milo.openUrl(link)} title={`Open ${f.title} in D2L`}>{what}</button>
  ) : (
    <span className={`em-file em-file--own ${bad ? "em-file--bad" : ""}`} title={f.title}>{what}</span>
  );
  return onDrop ? (
    <span className="em-chose">
      {name}
      <button onClick={onDrop} aria-label={`Don't use ${f.title}`} title="Don't use it"><Cross /></button>
    </span>
  ) : name;
}
const Cross = () => <svg viewBox="0 0 16 16" width="8" height="8" aria-hidden><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>;

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button className={`em-switch ${on ? "em-switch--on" : ""}`} role="switch" aria-checked={on} aria-label={label} title="Use my class files for studying" onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** What Milo can't find he asks, in one small box. */
function Tell({ ask, what, was, guess, onSay, onDone }: { ask?: string; what: ("exam" | "date" | "covers")[]; was?: StudentSaid; /** what may be on it: in the box, to accept or change */ guess?: string; onSay: (s: StudentSaid) => Promise<boolean>; onDone?: () => void }) {
  const [v, setV] = useState<StudentSaid>(was ?? (guess ? { covers: guess } : {}));
  const set = (k: "exam" | "date" | "covers") => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const said = Object.fromEntries(what.filter((k) => v[k]?.trim() && v[k] !== was?.[k]).map((k) => [k, v[k]])) as StudentSaid;
  const ready = Object.keys(said).length > 0 && (!what.includes("exam") || !!said.exam);
  return (
    <form
      className="em-tell"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void onSay(said).then((ok) => ok && onDone?.());
      }}
    >
      {ask && <label className="em-ask" htmlFor="em-first-box">{ask}</label>}
      <div className="em-boxes">
        {what.map((k, i) => guess ? (
          // (it grows with the guess: a "Yes" is only fair when all of it can be read)
          <textarea key={k} id="em-first-box" rows={1} maxLength={300} value={v[k] ?? ""} onChange={set(k)} placeholder="Chapters 5 to 7, or the topics" aria-label="What is on it" onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), e.currentTarget.form?.requestSubmit())} />
        ) : (
          <input
            key={k}
            id={i === 0 ? "em-first-box" : undefined}
            type={k === "date" ? "date" : "text"}
            className={k === "date" ? "em-date" : k === "exam" || what.length > 1 ? "em-wide" : ""}
            min={k === "date" ? dayValue(Date.now()) : undefined}
            maxLength={k === "date" ? undefined : 300}
            value={v[k] ?? ""}
            onChange={set(k)}
            placeholder={k === "exam" ? "Midterm, Exam 2..." : k === "covers" ? "Chapters 5 to 7, or the topics" : undefined}
            aria-label={k === "exam" ? "The name of the exam" : k === "date" ? "The day of the exam" : "What is on it"}
          />
        ))}
        <button className="kit-btn kit-btn--primary" disabled={!ready}>{guess && v.covers === guess ? "Yes" : "Save"}</button>
        {onDone && was && <button type="button" className="kit-btn" onClick={onDone}>Cancel</button>}
      </div>
    </form>
  );
}
