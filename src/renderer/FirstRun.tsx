// First run: under 60 seconds from "Hey, I'm Milo" to "Want me to start it?" on their real assignment.
// Name -> school (the scarf goes on) -> one D2L sign-in -> Milo reads their classes live -> the reveal -> the offer.
// Script: claude/milo-first-run-script.md. Nothing is asked for until it's needed (mic, screen, Chrome come later).

import { useEffect, useRef, useState } from "react";
import MiloArt, { type Pose } from "./MiloArt";
import { Confetti } from "./Effects";
import { firstOffer } from "./decide";
import { dayWord, goodGrade, LINES, sayCourse, sayTitle, countLine, hasUnknownLate, isLate, schoolMatches, weekOf, type DueItem } from "./firstRunCore";
import { readSchool, saveSchool, scarfColor, type School } from "./schools";
import { sfx } from "./sfx";
import { prefetch, voiceReady } from "./voice";
import { ON_SCREEN } from "./onScreen";

/** The offer: the soonest live item, else a past-due one that is not turned in (never "all caught up" over it). */
const pickOffer = (week: DueItem[]): DueItem | null => firstOffer(week) ?? week.find((x) => isLate(x)) ?? null;

export type FirstRunChoice = "do" | "help" | "teach" | "later" | "plan" | "screen";
type Step = "hi" | "school" | "connect" | "reading" | "reveal" | "offer" | "clear" | "failed" | "unsupported";
type Course = { name: string; short: string };

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const BAR = ["#a78bfa", "#60a5fa", "#34d399", "#fbbf24", "#f472b6", "#fb923c", "#22d3ee", "#c084fc"];

export default function FirstRun({
  name,
  setName,
  speaking,
  say,
  voice,
  onVoice,
  setPortal,
  signIn,
  openSignIn,
  onConnected,
  onFinish,
  hover,
  log,
}: {
  name: string;
  setName: (n: string) => void;
  speaking: boolean;
  say: (t: string) => Promise<void>;
  voice: boolean;
  onVoice: () => void;
  setPortal: (url: string) => void;
  signIn: boolean;
  openSignIn: (on: boolean) => void;
  onConnected: (portal: string) => void;
  onFinish: (choice: FirstRunChoice, item?: { title: string; course: string; due: string }) => void;
  hover: (on: boolean) => void;
  log: (ev: string, data?: Record<string, unknown>) => void;
}) {
  const [step, setStepState] = useState<Step>("hi");
  const [pose, setPose] = useState<Pose>("wave");
  const [line, setLine] = useState("");
  const [ready, setReady] = useState(false); // account up, so his real voice works
  const t0 = useRef(Date.now());
  const run = useRef(0); // bumps when the step changes, so an old sequence stops talking
  const stepNow = useRef<Step>("hi"); // the step right now, for handlers made once (the full list)
  const setStep = (s: Step) => {
    run.current++;
    stepNow.current = s;
    setStepState(s);
    log("firstrun_step", { step: s, s: Math.round((Date.now() - t0.current) / 1000) });
  };
  /** Milo says it (his bubble here, his voice out loud). Resolves when he's done, or false if the step moved on. */
  const talk = async (text: string, r = run.current): Promise<boolean> => {
    if (r !== run.current) return false;
    setLine(text);
    await say(text).catch(() => {});
    return r === run.current;
  };

  // ---- hello: the account comes up quietly first, so the very first word is in his real voice ----
  useEffect(() => {
    let alive = true;
    void (async () => {
      await Promise.race([window.milo.accountEnsure().catch(() => false), sleep(3500)]);
      voiceReady();
      void prefetch(LINES.hello, true);
      await sleep(650); // he lands first
      if (!alive) return;
      setReady(true);
      sfx.hop();
      await talk(LINES.hello);
      if (alive) setPose("idle");
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // get the next line ready while they type their name
  useEffect(() => {
    const n = name.trim();
    if (step !== "hi" || !n || !ready) return;
    const t = setTimeout(() => void prefetch(LINES.school(n)), 700);
    return () => clearTimeout(t);
  }, [name, step, ready]);

  const submitName = () => {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return;
    setName(n);
    setStep("school");
    setPose("happy");
    void talk(LINES.school(n), run.current + 0).then(() => setPose("idle"));
  };

  // ---- school ----
  const [q, setQ] = useState("");
  const [school, setSchool] = useState<School | null>(() => readSchool());
  const [burst, setBurst] = useState<{ seed: number; colors: string[] } | null>(null);
  const [custom, setCustom] = useState(false);
  const miloRef = useRef<HTMLDivElement>(null);
  const pickSchool = async (s: School) => {
    saveSchool({ id: s.id, scarf: true });
    setSchool(s);
    log("firstrun_school", { school: s.id });
    const r = ++run.current;
    setPose("celebrate");
    sfx.success();
    setBurst({ seed: Date.now(), colors: [...s.colors, scarfColor(s), "#ffffff"] });
    if (s.d2l) void prefetch(LINES.connect);
    await talk(LINES.repping(s.name), r);
    if (r !== run.current) return;
    setPose("idle");
    if (s.d2l) {
      setPortal(s.d2l);
      setStep("connect");
    } else setStep("unsupported");
  };
  const pickCustom = () => {
    const n = q.trim();
    if (!n) return;
    saveSchool({ id: "custom", custom: ["#7c4dff", "#ffffff"], name: n, scarf: false });
    setSchool({ id: "custom", name: n, colors: ["#7c4dff", "#ffffff"] });
    log("firstrun_school", { school: "custom" });
    setStep("unsupported");
  };
  const matches = schoolMatches(q);

  // ---- connect D2L ----
  const portalRef = useRef("");
  const [checking, setChecking] = useState(false);
  const opened = useRef(false);
  const connected = useRef(false);
  const goReading = () => {
    if (connected.current) return;
    connected.current = true;
    onConnected(portalRef.current);
    setStep("reading");
  };
  useEffect(() => {
    if (step !== "connect") return;
    const r = run.current;
    portalRef.current = school?.d2l ?? portalRef.current;
    connected.current = false;
    void (async () => {
      setChecking(true);
      setPose("think");
      const c = await window.milo.d2lCheck(portalRef.current).catch(() => ({ ok: false }));
      setChecking(false);
      if (r !== run.current) return;
      if (c.ok) {
        log("firstrun_d2l", { already: true });
        setPose("happy");
        sfx.success();
        await talk(LINES.already, r);
        return goReading();
      }
      setPose("point");
      await talk(LINES.connect, r);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  // While the sign-in window is open, notice the second they're in (no "I'm done" button needed).
  useEffect(() => {
    if (step !== "connect" || !signIn) return;
    opened.current = true;
    const t = setInterval(() => {
      void window.milo.d2lCheck(portalRef.current).then((c) => {
        if (!c.ok || connected.current) return;
        log("firstrun_d2l", { already: false, s: Math.round((Date.now() - t0.current) / 1000) });
        sfx.success();
        goReading();
        openSignIn(false);
      });
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, signIn]);
  // They closed the sign-in window (or tapped "I'm signed in"): check once, then carry on or take the other path.
  useEffect(() => {
    if (step !== "connect" || signIn || !opened.current || connected.current) return;
    void window.milo.d2lCheck(portalRef.current).then((c) => {
      if (connected.current) return;
      if (c.ok) return goReading();
      log("firstrun_d2l_failed", { closed: true });
      setStep("failed");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signIn]);

  // ---- reading: live, one class at a time ----
  const [found, setFound] = useState<string[]>([]);
  // whole: D2L's due list came back in full (it answered, and no item's status was left unread): only then is the week
  // stated as a count or "all caught up"
  /** `fullIn`: the full list (onD2lDueLater) has landed: the course read-out never overwrites it with the cut answer. */
  const data = useRef<{ courses: Course[]; week: DueItem[]; whole: boolean; grade: { name: string; pct: number } | null; gradesIn: boolean; fullIn?: boolean }>({ courses: [], week: [], whole: false, grade: null, gradesIn: false });
  useEffect(() => {
    if (step !== "reading") return;
    const r = run.current;
    const p = portalRef.current;
    setPose("think");
    setFound([]);
    void talk(LINES.reading, r);
    const slow = setTimeout(() => r === run.current && void talk(LINES.slow, r), 15000);
    const giveUp = setTimeout(() => {
      if (r !== run.current) return;
      log("firstrun_read_timeout", {});
      setStep("failed");
    }, 45000);
    void window.milo.home
      .grades(p)
      .then((g) => {
        data.current.grade = goodGrade(g);
        data.current.gradesIn = true;
      })
      .catch(() => {});
    void (async () => {
      const started = Date.now();
      const [cr, dr] = await Promise.all([window.milo.d2lCourses(p).catch(() => null), window.milo.d2lDue(p).catch(() => null)]);
      if (r !== run.current) return;
      if (!cr || !cr.ok) {
        clearTimeout(slow);
        clearTimeout(giveUp);
        log("firstrun_read_failed", { signin: cr ? cr.signin : null });
        return setStep("failed");
      }
      const courses = cr.courses.slice(0, 8);
      // he reads them out as he finds them
      for (const c of courses) {
        if (r !== run.current) return;
        setFound((f) => [...f, c.name]);
        sfx.tick();
        await sleep(260);
      }
      data.current.courses = courses;
      // the first answer's week, unless the full list (onD2lDueLater) landed while he was reading the classes out: a
      // cut list never overwrites the whole one
      const week = dr && dr.ok ? weekOf([...dr.items, ...(dr.closing ?? [])]) : [];
      // a past due item with no status read is unknown: the list is not whole (never "all caught up" over it)
      const whole = !!dr && dr.ok && !((dr.pending ?? 0) > 0) && !hasUnknownLate([...dr.items, ...(dr.closing ?? [])]);
      if (!data.current.fullIn) {
        data.current.week = week;
        data.current.whole = whole;
      }
      // what the reveal will say: the full list if it already landed
      const said = data.current;
      // the lines he's about to say, made now so the reveal never waits on his voice
      void prefetch(LINES.classes(courses.length));
      const soon0 = said.week.filter((x) => !isLate(x));
      if (soon0.length) void prefetch(said.whole ? countLine(soon0) : LINES.dueSoFar);
      const next = pickOffer(said.week);
      if (next) void prefetch(LINES.offer(sayTitle(next.title, sayCourse(next.course)), dayWord(next.due_iso), next.kind === "closes"));
      await sleep(Math.max(0, 1600 - (Date.now() - started))); // long enough to see him read
      clearTimeout(slow);
      clearTimeout(giveUp);
      if (r !== run.current) return;
      log("firstrun_read", { classes: courses.length, week: said.week.length, whole: said.whole, s:  Math.round((Date.now() - t0.current) / 1000) });
      setStep("reveal");
    })();
    return () => {
      clearTimeout(slow);
      clearTimeout(giveUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // the full list, when the read above answered before every status read was over (`pending`): the week and "whole"
  // catch up, so a list said as "so far" is never later counted as whole. A step already picked (offer or clear) is
  // picked again from the NEW week: work that just landed is offered, never shown under "You're all caught up". During
  // the reading and the reveal nothing changes here: the reveal picks from data.current when it ends.
  const [, setFull] = useState(0);
  useEffect(
    () =>
      window.milo.onD2lDueLater?.((full) => {
        data.current.week = weekOf([...full.items, ...(full.closing ?? [])]);
        data.current.whole = !((full.pending ?? 0) > 0) && !hasUnknownLate([...full.items, ...(full.closing ?? [])]);
        data.current.fullIn = true;
        log("firstrun_full_list", { week: data.current.week.length, whole: data.current.whole });
        setFull((n) => n + 1);
        const was = stepNow.current;
        const now: Step = pickOffer(data.current.week) ? "offer" : "clear";
        if ((was === "offer" || was === "clear") && now !== was) setStep(now);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // ---- the reveal ----
  const [shownClasses, setShownClasses] = useState(0);
  const [shownDue, setShownDue] = useState(0);
  const [gradeChip, setGradeChip] = useState<{ name: string; pct: number } | null>(null);
  useEffect(() => {
    if (step !== "reveal") return;
    const r = run.current;
    const { courses, week, whole } = data.current;
    void (async () => {
      setShownClasses(0);
      setShownDue(0);
      for (let i = 1; i <= courses.length; i++) {
        await sleep(170);
        if (r !== run.current) return;
        setShownClasses(i);
        sfx.tick();
      }
      setPose("happy");
      if (courses.length && !(await talk(LINES.classes(courses.length), r))) return;
      const soon = week.filter((x) => !isLate(x));
      if (soon.length) {
        for (let i = 1; i <= Math.min(soon.length, 5); i++) {
          await sleep(200);
          if (r !== run.current) return;
          setShownDue(i);
          sfx.tick();
        }
        if (!(await talk(whole ? countLine(soon) : LINES.dueSoFar, r))) return;
      }
      const g = data.current.grade;
      if (g) {
        setGradeChip(g);
        setPose("celebrate");
        sfx.chime();
        if (!(await talk(LINES.grade(g.pct, sayCourse(g.name)), r))) return;
      }
      // the week as it is now: a full list that landed during the reveal is the one picked from
      setStep(pickOffer(data.current.week) ? "offer" : "clear");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // ---- the offer ----
  const offerItem = pickOffer(data.current.week);
  useEffect(() => {
    if (step === "offer" && offerItem) {
      setPose("point");
      const say1 = (x: DueItem) => sayTitle(x.title, sayCourse(x.course));
      const late = data.current.week.filter((x) => isLate(x));
      if (isLate(offerItem)) void talk(LINES.offerLate(say1(offerItem)));
      else if (late.length) void talk(`${LINES.late(say1(late[0]))} ${LINES.offer(say1(offerItem), dayWord(offerItem.due_iso), offerItem.kind === "closes")}`);
      else void talk(LINES.offer(say1(offerItem), dayWord(offerItem.due_iso), offerItem.kind === "closes"));
    }
    if (step === "clear") {
      // "all caught up" only when the list is whole AND the week has no work
      const caughtUp = data.current.whole && !data.current.week.length;
      setPose(caughtUp ? "happy" : "idle");
      void talk(caughtUp ? LINES.clear : LINES.notWhole);
    }
    if (step === "unsupported") {
      setPose("idle");
      void talk(LINES.unsupported);
    }
    if (step === "failed") {
      const r = run.current;
      setPose("idle");
      void talk(LINES.failed, r).then((ok) => ok && talk(LINES.failed2, r));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const finish = async (choice: FirstRunChoice) => {
    const item = offerItem ? { title: offerItem.title, course: offerItem.course, due: offerItem.due } : undefined;
    log("firstrun_done", { choice, s: Math.round((Date.now() - t0.current) / 1000), step });
    run.current++;
    if (choice === "later") {
      setPose("wave");
      setLine(LINES.later);
      await say(LINES.later).catch(() => {});
    }
    onFinish(choice, item);
  };

  // ---- "my school uses D2L" (a school we don't list yet) ----
  const [ownUrl, setOwnUrl] = useState("");
  const [askUrl, setAskUrl] = useState(false);
  const useOwnD2l = () => {
    const u = ownUrl.trim();
    if (!/^(https?:\/\/)?[\w.-]+\.\w+/.test(u)) return;
    const url = /^https?:\/\//.test(u) ? u : `https://${u}`;
    portalRef.current = url;
    setPortal(url);
    setSchool((s) => (s ? { ...s, d2l: url } : s));
    log("firstrun_own_d2l", {});
    setStep("connect");
  };

  // ---- layout ----
  const shifted = signIn && step === "connect";
  const accent = school ? scarfColor(school) : "#a78bfa";
  const muteBtn = (
    <button className={`fr-mute ${voice ? "" : "fr-mute--off"}`} onClick={onVoice} title={voice ? "Mute Milo" : "Unmute Milo"} aria-label={voice ? "Mute Milo" : "Unmute Milo"}>
      {voice ? (
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
          <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
          <path d="M16.5 9.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
  const pct = (() => {
    const order: Step[] = ["hi", "school", "connect", "reading", "reveal", "offer"];
    const i = order.indexOf(step);
    return i < 0 ? 100 : Math.round(((i + 1) / order.length) * 100);
  })();

  const { courses, week, whole } = data.current;
  // the rows match the count line: the count is over the not-late items; late ones are shown apart, as past due
  const soonRows = week.filter((x) => !isLate(x));
  const lateRows = week.filter((x) => isLate(x));
  return (
    <div className={`${ON_SCREEN.setup} ${shifted ? "fr--left" : ""}`} style={{ "--fr-accent": accent } as React.CSSProperties}>
      <div className="fr-glow" />
      <div className="fr-row">
        {/* Milo, big, with his own speech bubble */}
        <div className="fr-milo" ref={miloRef} onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          {line && (
            <div className="fr-bubble" key={line}>
              {line}
            </div>
          )}
          <div
            className={`fr-milo__art ${ready ? "fr-milo__art--in" : ""}`}
            onClick={() => {
              sfx.hop();
              setPose((p) => (p === "celebrate" ? p : "happy"));
            }}
          >
            <MiloArt pose={pose} speaking={speaking} height={shifted ? 200 : 260} title="Milo" />
          </div>
          <div className="fr-shadow" />
        </div>

        <div className={`fr-card fr-card--${step}`} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          <div className="fr-top">
            <div className="fr-progress">
              <span style={{ width: `${pct}%` }} />
            </div>
            {muteBtn}
          </div>

          {step === "hi" && (
            <div className="fr-step">
              <div className="fr-big">Hey, I'm Milo.</div>
              <p className="fr-sub">I help with school. Classes, deadlines, papers, homework.</p>
              <label className="fr-label" htmlFor="fr-name">
                What should I call you?
              </label>
              <input id="fr-name" className="fr-input" autoFocus value={name} placeholder="Your first name" maxLength={30} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submitName()} />
              <div className="fr-actions">
                <button className="fr-go" disabled={!name.trim()} onClick={submitName}>
                  That's me
                </button>
              </div>
            </div>
          )}

          {step === "school" && (
            <div className="fr-step">
              <div className="fr-big">Where do you go to school?</div>
              {!custom ? (
                <>
                  <input className="fr-input" autoFocus value={q} placeholder="Search your school" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && matches[0] && void pickSchool(matches[0])} />
                  <div className="fr-schools" role="listbox" aria-label="Schools">
                    {matches.map((s) => (
                      <button key={s.id} role="option" aria-selected={school?.id === s.id} className={`fr-school ${school?.id === s.id ? "fr-school--on" : ""}`} onClick={() => void pickSchool(s)}>
                        <span className="fr-swatch" style={{ background: `linear-gradient(135deg, ${s.colors[0]} 50%, ${s.colors[1]} 50%)` }} />
                        <b>{s.name}</b>
                        {s.d2l && <em>Ready</em>}
                      </button>
                    ))}
                    {!matches.length && <div className="fr-empty">No match yet.</div>}
                  </div>
                  <button className="fr-link" onClick={() => setCustom(true)}>
                    My school isn't here
                  </button>
                </>
              ) : (
                <>
                  <input className="fr-input" autoFocus value={q} placeholder="Your school's name" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && pickCustom()} />
                  <div className="fr-actions">
                    <button className="fr-ghost" onClick={() => setCustom(false)}>
                      Back
                    </button>
                    <button className="fr-go" disabled={!q.trim()} onClick={pickCustom}>
                      That's my school
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {step === "connect" && (
            <div className="fr-step">
              <div className="fr-big">Connect your classes</div>
              <p className="fr-sub">One sign-in to D2L. After that, I keep up with everything myself.</p>
              {checking ? (
                <div className="fr-wait">
                  <span className="fr-spin" /> Checking if you're already signed in…
                </div>
              ) : signIn ? (
                <div className="fr-wait">
                  <span className="fr-spin" />
                  <div>
                    Sign in on the right. Check <b>Keep me signed in</b>. I'll notice the second you're in.
                  </div>
                </div>
              ) : (
                <div className="fr-actions">
                  <button className="fr-go fr-go--wide" onClick={() => (sfx.hop(), openSignIn(true))}>
                    Sign in to D2L
                  </button>
                </div>
              )}
            </div>
          )}

          {step === "reading" && (
            <div className="fr-step">
              <div className="fr-big">Reading your classes…</div>
              <div className="fr-scan">
                <span className="fr-scan__beam" />
              </div>
              <div className="fr-found">
                {found.map((n, i) => (
                  <div key={n + i} className="fr-found__row">
                    <span className="fr-check">✓</span> {n}
                  </div>
                ))}
              </div>
            </div>
          )}

          {(step === "reveal" || step === "offer" || step === "clear") && (
            <div className="fr-step">
              {step === "clear" && data.current.whole && !data.current.week.length && (
                <>
                  <div className="fr-big">You're all caught up</div>
                  <p className="fr-sub">Nothing's due in the next 7 days.</p>
                </>
              )}
              {step === "clear" && !(data.current.whole && !data.current.week.length) && (
                <>
                  <div className="fr-big">I couldn't read all your due dates yet</div>
                  <p className="fr-sub">Ask me &ldquo;what&rsquo;s due&rdquo; in a minute.</p>
                </>
              )}
              {courses.length > 0 && <div className="fr-kicker">YOUR CLASSES</div>}
              <div className="fr-classes">
                {courses.slice(0, shownClasses).map((c, i) => (
                  <div key={c.name} className="fr-class" style={{ "--bar": BAR[i % BAR.length] } as React.CSSProperties}>
                    <b>{c.short}</b>
                    <span>{c.name}</span>
                    {gradeChip && gradeChip.name === c.short && <em className="fr-grade">{gradeChip.pct}%</em>}
                  </div>
                ))}
              </div>
              {(shownDue > 0 || step !== "reveal") && soonRows.length > 0 && (
                <>
                  <div className="fr-kicker">{soonRows.every((x) => x.kind === "closes") ? LINES.closingHead : LINES.dueHead}</div>
                  <div className="fr-due">
                    {soonRows.slice(0, step === "reveal" ? shownDue : 5).map((x) => {
                      const hot = x.due_iso ? Date.parse(x.due_iso) - Date.now() < 48 * 3600e3 : false;
                      const isOffer = step === "offer" && offerItem && x.title === offerItem.title && x.course === offerItem.course;
                      return (
                        <div key={x.course + x.title} className={`fr-due__row ${isOffer ? "fr-due__row--offer" : ""}`}>
                          <div>
                            <b>{x.title}</b>
                            <span>{x.course}</span>
                          </div>
                          <em className={hot ? "fr-hot" : ""}>{dayWord(x.due_iso)}</em>
                        </div>
                      );
                    })}
                    {whole && soonRows.length > 5 && step !== "reveal" && <div className="fr-more">+{soonRows.length - 5} more</div>}
                  </div>
                </>
              )}
              {(shownDue > 0 || step !== "reveal") && lateRows.length > 0 && (
                <>
                  <div className="fr-kicker">{LINES.pastDue}</div>
                  <div className="fr-due">
                    {lateRows.map((x) => {
                      const isOffer = step === "offer" && offerItem && x.title === offerItem.title && x.course === offerItem.course;
                      return (
                        <div key={x.course + x.title} className={`fr-due__row ${isOffer ? "fr-due__row--offer" : ""}`}>
                          <div>
                            <b>{x.title}</b>
                            <span>{x.course}</span>
                          </div>
                          <em className="fr-hot">past due</em>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {step === "offer" && offerItem && (
                <div className="fr-offer">
                  <button className="fr-go" onClick={() => void finish("do")}>
                    Do it for me
                  </button>
                  <button className="fr-alt" onClick={() => void finish("help")}>
                    Help me do it
                  </button>
                  <button className="fr-alt" onClick={() => void finish("teach")}>
                    Teach me first
                  </button>
                  <button className="fr-ghost" onClick={() => void finish("later")}>
                    Not now
                  </button>
                </div>
              )}
              {step === "clear" && (
                <div className="fr-actions">
                  <button className="fr-ghost" onClick={() => void finish("later")}>
                    Not now
                  </button>
                  <button className="fr-go" onClick={() => void finish("plan")}>
                    Make a plan
                  </button>
                </div>
              )}
            </div>
          )}

          {step === "failed" && (
            <div className="fr-step">
              <div className="fr-big">We'll connect D2L later</div>
              <p className="fr-sub">I can still help with whatever homework is on your screen.</p>
              <div className="fr-actions">
                <button className="fr-ghost" onClick={() => setStep("connect")}>
                  Try again
                </button>
                <button className="fr-ghost" onClick={() => void finish("later")}>
                  Later
                </button>
                <button className="fr-go" onClick={() => void finish("screen")}>
                  Look at my screen
                </button>
              </div>
            </div>
          )}

          {step === "unsupported" && (
            <div className="fr-step">
              <div className="fr-big">Homework help is ready</div>
              <p className="fr-sub">I don't know {school?.name ?? "your school"}'s class system yet. Open any homework and I'll help with it.</p>
              {askUrl ? (
                <>
                  <input className="fr-input" autoFocus value={ownUrl} placeholder="Your D2L home page, like d2l.yourschool.edu" onChange={(e) => setOwnUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && useOwnD2l()} />
                  <div className="fr-actions">
                    <button className="fr-ghost" onClick={() => setAskUrl(false)}>
                      Back
                    </button>
                    <button className="fr-go" disabled={!ownUrl.trim()} onClick={useOwnD2l}>
                      Connect
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button className="fr-link" onClick={() => setAskUrl(true)}>
                    My school uses D2L
                  </button>
                  <div className="fr-actions">
                    <button className="fr-ghost" onClick={() => void finish("later")}>
                      Got it
                    </button>
                    <button className="fr-go" onClick={() => void finish("screen")}>
                      Look at my screen
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {burst && miloRef.current && (
        <Confetti
          key={burst.seed}
          seed={burst.seed}
          colors={burst.colors}
          z={90}
          x={miloRef.current.getBoundingClientRect().left + miloRef.current.getBoundingClientRect().width / 2}
          y={miloRef.current.getBoundingClientRect().top + miloRef.current.getBoundingClientRect().height * 0.45}
        />
      )}
    </div>
  );
}
