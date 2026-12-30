// The first five minutes, drawn: Milo on his horizon, one line above him, one card below. firstLogic.ts has the order and the
// words; HomeApp.tsx shows the stage in place of Home until they are through, and never to someone who already uses Aevos.
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { saveSchool, SCHOOLS } from "../../schools";
import { FILE_TYPES, readFile } from "./files";
import { choicesFor, classInSyllabus, classNames, going, gotHelp, keepFirst, MOST, PROMISES, readFirst, SAY, SEES, tidyName, todos, withClasses, type Choice, type First, type Klass, type Step, type Todo } from "./firstLogic";
import { schoolUrl } from "./homeLogic";
import { Icon } from "./Shell";
import type { PastChat } from "./chats";
import "./First.css";

type Milo = Window["milo"];
export type FirstRun = {
  f: First | null;
  /** hello, safe, classes or desk: the whole page is this */
  stage: "hello" | "safe" | "classes" | "desk" | null;
  inside: boolean;
  go: (s: Step, more?: Partial<First>) => void;
  /** straight home, from anywhere in it */
  end: (more?: Partial<First>) => void;
  mark: (more: Partial<First>) => void;
  again: () => void;
  /** the classes card by itself, later on: to add one, or to connect the school */
  solo: "add" | "school" | null;
  add: (how: "add" | "school") => void;
};
export function useFirst(on: boolean, chats: PastChat[]): FirstRun {
  const [f, setF] = useState<First | null>(() => readFirst(localStorage)); // (read whatever `on` says: on a brand new Mac the first frame does not know yet which look it is)
  const now = useRef(f);
  now.current = f;
  const [solo, setSolo] = useState<FirstRun["solo"]>(null);
  const put = useCallback((n: First) => (keepFirst(localStorage, n), (now.current = n), setF(n)), []);
  const mark = useCallback((more: Partial<First>) => now.current && put({ ...now.current, ...more }), [put]);
  const go = useCallback((step: Step, more: Partial<First> = {}) => (setSolo(null), (now.current || step !== "home") && put({ ...now.current, ...more, step })), [put]);
  const helped = !!f && !f.helped && gotHelp(chats);
  useEffect(() => {
    if (helped) mark({ helped: true });
  }, [helped, mark]);
  const live = !on ? null : solo ? "classes" : going(f) ? f.step : null;
  return {
    f: on ? f : null,
    stage: live === "inside" ? null : (live as FirstRun["stage"]),
    inside: live === "inside",
    solo: on ? solo : null,
    add: setSolo,
    go,
    mark,
    end: useCallback((more = {}) => go("home", more), [go]),
    again: useCallback(() => put({ step: "hello" }), [put]),
  };
}

type Stage = {
  M: Milo;
  first: FirstRun;
  boxRef: MutableRefObject<HTMLElement | null>;
  online: boolean;
  classes: Klass[];
  onClasses: (l: Klass[]) => void;
  /** the school let him in */
  onSchool: (url: string) => void;
  /** a class arrived: Milo is glad */
  onGlad: () => void;
  /** open this class's page, with the syllabus they added */
  onInside: (id: string, syllabus: File | null) => void;
  /** "I've used Aevos before" */
  onBeen: () => void;
  /** he is out on their screen */
  out: boolean;
  /** the school's sign-in page is up on the right: this keeps to the left */
  onAside: (on: boolean) => void;
  /** a file dropped anywhere on the page */
  dropped: File | null;
  /** they are home */
  onHome: () => void;
};
export default function FirstStage(p: Stage) {
  const s = p.first.stage;
  return s === "hello" ? <Hello {...p} /> : s === "safe" ? <Safe {...p} /> : s === "classes" ? <Classes {...p} /> : s === "desk" ? <Desk {...p} /> : null;
}
/** One line above him, the card below, and the way past it. */
function Page({ p, head, sub, children, under, name }: { p: Stage; head: string; sub: string; children: ReactNode; under?: ReactNode; name: string }) {
  return (
    <div className="bx-home f1" data-step={name}>
      <div className="bx-hero" aria-live="polite">
        <h1>{head}</h1>
        <p><span>{sub}</span></p>
      </div>
      <section className="bx-box f1-box" ref={(el) => void (p.boxRef.current = el)} aria-label={head}>{children}</section>
      <div className="f1-under">{under}</div>
    </div>
  );
}

function Hello(p: Stage) {
  const [name, setName] = useState(() => localStorage.getItem("milo.name") || "");
  const save = () => {
    const n = tidyName(name);
    if (!n) return;
    try {
      localStorage.setItem("milo.name", n); // (Milo on the screen hears it too)
    } catch {
      /* this time only */
    }
    p.M.setName?.(n);
    p.onGlad();
    p.first.go("safe");
  };
  return (
    <Page p={p} name="hello" head={SAY.hello} sub={SAY.helloSub} under={<><button className="bx-link" onClick={p.onBeen}>{SAY.been}</button><button className="bx-link" onClick={() => (p.first.end(), p.onHome())}>{SAY.skip}</button></>}>
      <form className="f1-ask" onSubmit={(e) => (e.preventDefault(), save())}>
        <label htmlFor="f1-name" className="hb-sr">{SAY.ask}</label>
        <input id="f1-name" autoFocus value={name} placeholder={SAY.ask} maxLength={30} autoComplete="given-name" spellCheck={false} onChange={(e) => setName(e.target.value)} />
        <button className="bx-go" disabled={!name.trim()}>That's me</button>
      </form>
    </Page>
  );
}

function Safe(p: Stage) {
  const [more, setMore] = useState(false);
  return (
    <Page p={p} name="safe" head={SAY.safe(localStorage.getItem("milo.name") || "")} sub={SAY.safeSub}>
      <div className="f1-in" data-more={more ? "" : undefined}>
        {more ? (
          <dl className="f1-sees">
            {SEES.map((x) => <div key={x.what}><dt>{x.what}</dt><dd>{x.how}</dd></div>)}
          </dl>
        ) : (
          <ul className="f1-vows">
            {PROMISES.map((x) => <li key={x.text}><Icon k={x.icon} size={21} /> {x.text}</li>)}
          </ul>
        )}
      </div>
      <div className="bx-row f1-row">
        <button className="bx-link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Back" : SAY.sees}</button>
        <span className="bx-flex" />
        <button className="bx-go" autoFocus onClick={() => p.first.go("classes")}>{SAY.safeGo}</button>
      </div>
    </Page>
  );
}

const READ_MS = 25_000; // his classes are waited for this long
const SIGN_MS = 6 * 60_000; // and a sign-in this long: then it is said, and they can type
/** This, or `fallback` when it takes too long or breaks. */
const soon = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> => Promise.race([p.catch(() => fallback), new Promise<T>((r) => window.setTimeout(() => r(fallback), ms))]);
type Phase = "type" | "where" | "looking" | "sign" | "reading";
function Classes(p: Stage) {
  const { M, classes } = p;
  const solo = p.first.solo;
  const added = useRef(new Set<string>()); // typed here, now: only these can be taken out here. (Never told from the list: it may still be loading)
  const chips = solo ? classes.filter((c) => added.current.has(c.id)) : classes;
  const [came, setCame] = useState(false); // the school's classes came in
  const [text, setText] = useState(""), [say, setSay] = useState(""), [phase, setPhase] = useState<Phase>(solo === "school" ? "where" : "type"), [where, setWhere] = useState(SCHOOLS.find((s) => s.d2l)?.name ?? "");
  const [syllabus, setSyllabus] = useState<{ file: File; id: string } | null>(null); // added, and the class it is for
  const waiting = useRef<File | null>(null);
  const pick = useRef<HTMLInputElement>(null), box = useRef<HTMLInputElement>(null);
  const run = useRef(0); // (they went back: what was still being asked of the school is let go)
  const aside = useRef(p.onAside);
  aside.current = p.onAside;
  const shut = () => (run.current++, M.home.action({ kind: "school", on: false }), aside.current(false));
  const up = useRef(false); // the sign-in page is up
  useEffect(() => () => void (run.current++, up.current && (M.home.action({ kind: "school", on: false }), aside.current(false))), [M]);
  const add = async (raw: string) => {
    const names = classNames(raw);
    if (!names.length) return;
    const had = await M.kit.classes().catch(() => null);
    const before = (had?.classes ?? classes) as Klass[], next = withClasses(before, names);
    if (next.length === before.length) return setSay(before.length >= MOST ? SAY.full : "You have that one already."), setText("");
    const saved = await M.kit.saveClasses(next, had?.active ?? null).catch(() => null);
    if (!saved) return setSay("I couldn't save that. Try again.");
    for (const c of next.slice(before.length)) added.current.add(c.id);
    if (waiting.current) (setSyllabus({ file: waiting.current, id: next[before.length].id }), (waiting.current = null));
    p.onClasses(saved.classes as Klass[]);
    p.onGlad();
    setText("");
    setSay(next.length - before.length < names.length && next.length >= MOST ? SAY.full : "");
    box.current?.focus();
  };
  const drop = async (id: string) => {
    const had = await M.kit.classes().catch(() => null);
    const saved = await M.kit.saveClasses(((had?.classes ?? classes) as Klass[]).filter((c) => c.id !== id), had?.active ?? null).catch(() => null);
    if (saved) p.onClasses(saved.classes as Klass[]);
    if (syllabus?.id === id) setSyllabus(null);
    box.current?.focus();
  };
  const read = async (file: File) => {
    setSay("Reading it");
    const r = await readFile(M, file);
    if (!r.ok) return setSay(r.why);
    waiting.current = file;
    const guess = classInSyllabus(r.file.parts.map((x) => x.text).join("\n").slice(0, 4000), file.name);
    setText(guess);
    setSay(guess ? SAY.isIt : SAY.noName);
    window.setTimeout(() => (box.current?.focus(), box.current?.select()), 30);
  };
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (p.dropped) void readRef.current(p.dropped);
  }, [p.dropped]);
  /** The school: already signed in on this Mac, or its own page on the right until they are. */
  const connect = async () => {
    const url = schoolUrl(where);
    if (!url) return setSay(SAY.notSchool);
    const mine = ++run.current, left = () => mine !== run.current, inYet = () => soon(M.d2lCheck(url).then((c) => !!c?.ok), 10_000, false);
    setSay("");
    setPhase("looking");
    const from = Date.now();
    let ok = await inYet();
    if (left()) return;
    if (!ok) {
      setPhase("sign");
      up.current = true;
      aside.current(true);
      M.home.action({ kind: "school", on: true, url });
      while (!ok) {
        await new Promise((r) => setTimeout(r, 2500));
        if (left()) return;
        ok = await inYet();
        if (left()) return;
        if (!ok && Date.now() - from > SIGN_MS) return back(), setSay(SAY.notIn);
      }
      up.current = false;
      M.home.action({ kind: "school", on: false });
      aside.current(false);
    }
    setPhase("reading");
    const s = SCHOOLS.find((x) => x.d2l === url);
    if (s) saveSchool({ id: s.id, scarf: true });
    p.onSchool(url);
    for (const until = Date.now() + READ_MS; Date.now() < until; ) {
      const r = await soon(M.classesSync(url), Math.max(1000, until - Date.now()), null);
      if (left()) return;
      if (r?.ok) {
        const l = ((await M.kit.classes().catch(() => null))?.classes ?? []) as Klass[];
        if (left()) return;
        if (l.length) {
          // one at a time, so they see their own space fill up
          for (let n = Math.min(classes.length, l.length - 1) + 1; n <= l.length; n++) {
            p.onClasses(l.slice(0, n));
            p.onGlad();
            await new Promise((done) => setTimeout(done, 420));
            if (left()) return void p.onClasses(l);
          }
          p.onClasses(l);
          if (solo === "school" && !r.more) return p.onHome(); // (they came to connect: that is done)
          setCame(true);
          setPhase("type");
          return setSay(r.more ? SAY.cut(r.more) : "");
        }
      }
      await new Promise((done) => setTimeout(done, 3000));
      if (left()) return;
    }
    setPhase("type");
    setSay(SAY.noRead);
  };
  // "I'm signed in", on the school's page: looked at once more, and said when he isn't
  useEffect(
    () =>
      M.home.onEcho((e) => {
        if (e.kind !== "school_closed" || !up.current) return;
        void M.d2lCheck(schoolUrl(where) ?? "").then((c) => c?.ok || !up.current || (back(), setSay(SAY.notIn)), () => {});
      }),
    [M, where] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const back = () => (shut(), (up.current = false), setPhase("type"), setSay(""), window.setTimeout(() => box.current?.focus(), 30));
  const done = () => {
    const at = classes.find((c) => c.id === syllabus?.id) ?? chips[0] ?? classes[0];
    if (!at) return p.first.go("desk"); // (no class: nothing to open yet)
    p.onInside(at.id, syllabus?.file ?? null);
  };
  const asking = phase === "where", busy = phase === "looking" || phase === "reading" || phase === "sign";
  return (
    <Page p={p} name="classes" head={asking ? SAY.where : phase === "sign" ? SAY.signHead : phase === "reading" ? SAY.inNow : solo ? SAY.addOne : SAY.classes} sub={asking || phase === "sign" ? SAY.whereSub : SAY.classesSub} under={solo ? <button className="bx-link" onClick={p.onHome}>{SAY.never}</button> : !busy && !asking && !classes.length && <button className="bx-link" onClick={done}>{SAY.later}</button>}>
      {busy ? (
        <div className="f1-ask f1-wait" role="status">
          <i className="hb-spin" aria-hidden="true" />
          <span>{phase === "looking" ? SAY.looking : phase === "sign" ? SAY.signIn : SAY.reading}</span>
          <button className="bx-quiet" onClick={back}>{SAY.typeIt}</button>
        </div>
      ) : asking ? (
        <form className="f1-ask" onSubmit={(e) => (e.preventDefault(), void connect())}>
          <label htmlFor="f1-school" className="hb-sr">{SAY.where}</label>
          <input id="f1-school" key="school" autoFocus value={where} autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()} onChange={(e) => (setWhere(e.target.value), setSay(""))} />
          <button className="bx-quiet" type="button" onClick={back}>Back</button>
          <button className="bx-go" disabled={!where.trim()}>Connect</button>
        </form>
      ) : (
        <form className="f1-ask" onSubmit={(e) => (e.preventDefault(), text.trim() ? void add(text) : chips.length && done())}>
          <label htmlFor="f1-class" className="hb-sr">Type a class</label>
          <input id="f1-class" key="class" ref={box} autoFocus value={text} placeholder={chips.length ? "Another one" : SAY.type} autoComplete="off" spellCheck={false} onChange={(e) => (setText(e.target.value), setSay(""))} />
          {(!!text.trim() || !chips.length) && <button className={chips.length ? "bx-quiet" : "bx-go"} disabled={!text.trim()}>Add</button>}
        </form>
      )}
      {say && <p className="f1-say" role="status">{say}</p>}
      {!busy && !asking && chips.length > 0 && (
        <div className="f1-chips">
          {chips.map((c) => <span key={c.id} style={{ "--c": c.color } as React.CSSProperties}><i aria-hidden="true" />{c.name}{syllabus?.id === c.id && <Icon k="file" size={14} />}{added.current.has(c.id) && <button aria-label={`Take out ${c.name}`} onClick={() => void drop(c.id)}><Icon k="x" size={12} w={2} /></button>}</span>)}
        </div>
      )}
      {!busy && !asking && (
        <div className="bx-row f1-row">
          <button className="bx-withmilo" disabled={!p.online} title={p.online ? SAY.schoolHint : SAY.offline} onClick={() => (setSay(""), setPhase("where"))}><Icon k="globe" size={19} /> <span>{SAY.school}</span></button>
          <button className="bx-withmilo" onClick={() => pick.current?.click()}><Icon k="file" size={19} /> <span>{SAY.syllabus}</span></button>
          <input ref={pick} type="file" accept={FILE_TYPES} hidden onChange={(e) => (e.target.files?.[0] && void read(e.target.files[0]), (e.target.value = ""))} />
          <span className="bx-flex" />
          {(chips.length > 0 || came) && <button className="bx-go" onClick={done}>{SAY.classesGo}</button>}
        </div>
      )}
    </Page>
  );
}

const canSee = async (M: Milo): Promise<boolean> => !!(await M.perms().catch(() => null))?.screen;
function Desk(p: Stage) {
  const { M, first } = p;
  const [sent, setSent] = useState(false), [eyes, setEyes] = useState<"ask" | "wait" | "no" | "yes" | null>(null);
  const over = () => (M.home.action({ kind: "come_out", on: false }), first.end({ out: true }), p.onHome());
  const bring = async () => {
    M.home.action({ kind: "come_out", on: true });
    first.mark({ out: true });
    setSent(true);
    setEyes((await canSee(M)) ? "yes" : "ask");
  };
  // the Mac restarted him for the permission: on from there
  useEffect(() => {
    if (first.f?.out) void bring();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // they turned it on in System Settings and came back
  useEffect(() => {
    if (eyes !== "wait") return;
    const look = () => void canSee(M).then((ok) => ok && setEyes("yes"));
    const t = window.setInterval(look, 2000);
    return () => window.clearInterval(t);
  }, [eyes, M]);
  const line = eyes === "wait" ? SAY.eyesOn : eyes === "no" ? SAY.eyesNo : eyes === "yes" ? SAY.deskYes : SAY.eyes;
  return (
    <Page p={p} name="desk" head={sent ? SAY.deskOut : SAY.desk} sub={SAY.deskSub} under={!sent && <button className="bx-link" onClick={() => (first.end(), p.onHome())}>{SAY.notNow}</button>}>
      {!sent ? (
        <div className="f1-ask f1-one"><button className="bx-go" autoFocus onClick={() => void bring()}>{SAY.deskGo}</button></div>
      ) : (
        <div className="f1-ask f1-eyes">
          <span role="status">{eyes ? line : ""}</span>
          {eyes === "ask" && <button className="bx-quiet" onClick={() => setEyes("no")}>{SAY.notNow}</button>}
          {eyes === "ask" && <button className="bx-go" autoFocus onClick={() => (setEyes("wait"), void M.permAsk("screen"))}>{SAY.eyesGo}</button>}
          {eyes && eyes !== "ask" && <button className="bx-go" key={eyes} autoFocus onClick={over}>{SAY.toHome}</button>}
        </div>
      )}
    </Page>
  );
}

/** Three things for this class, under the message box: each one really happens. */
export function FirstTry({ name, online, files, due, onPick, onLater }: { name: string; online: boolean; files: boolean; due: { title: string }[]; onPick: (c: Choice) => void; onLater: () => void }) {
  return (
    <div className="f1-try">
      <div className="bx-room" role="group" aria-label="Try one">
        {choicesFor({ name, online, files, due }).map((c, i) => (
          <button key={c.id} className={i ? "" : "main"} onClick={() => onPick(c)}>
            <b>{c.label}</b>
            <small>{c.hint}</small>
          </button>
        ))}
      </div>
      <button className="bx-link" onClick={onLater}>{SAY.later}</button>
    </div>
  );
}
/** One quiet line over the message box, with one thing to press. */
export function FirstBar({ text, go, onGo, onNo }: { text: string; go: string; onGo: () => void; onNo?: () => void }) {
  return (
    <div className="f1-bar" role="status">
      <span>{text}</span>
      <button className="bx-go" onClick={onGo}>{go}</button>
      {onNo && <button className="bx-link" onClick={onNo}>{SAY.notNow}</button>}
    </div>
  );
}
/** What is left, on Home: it ticks itself, can be closed, and is gone when it is all done. */
export function FirstList({ f, name, classes, chats, guest, onDo, onClose }: { f: First | null; name: string; classes: number; chats: PastChat[]; guest: boolean; onDo: (id: Todo["id"]) => void; onClose: () => void }) {
  if (!f || f.closed || f.step !== "home") return null;
  const l = todos(f, { name, classes, helped: gotHelp(chats), guest });
  if (l.every((x) => x.done)) return null;
  return (
    <div className="f1-list" role="group" aria-label={SAY.settling}>
      {l.map((x) =>
        x.done ? <span key={x.id}><Icon k="check" size={14} w={2.4} /> {x.label}<i className="hb-sr"> done</i></span> : <button key={x.id} title={x.id === "account" ? SAY.signinWhy : undefined} onClick={() => onDo(x.id)}><i aria-hidden="true" /> {x.label}</button>
      )}
      <button className="f1-x" aria-label="Close this list" onClick={onClose}><Icon k="x" size={13} w={2} /></button>
    </div>
  );
}
