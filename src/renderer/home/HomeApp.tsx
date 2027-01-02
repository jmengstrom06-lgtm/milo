// Home base: Milo's real app window. Looks and works like ChatGPT/Claude, opens on your week,
// and it's the SAME Milo as the frog: what you type runs through his command router, and everything
// he does (steps, jobs, papers, lectures, undo) shows up here live.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { firstOffer, stripFiller } from "../decide";
import MiloFrog, { type FrogMood, type FrogOutfit } from "./MiloFrog";
import { levelSeen, markLevelSeen, OUTFITS, readGrowth, readMoments, setOutfit, unlocked, XP } from "./growth";
import SchoolPicker from "./SchoolPicker";
import { readSchool, SCHOOLS } from "../schools";
import ExamNight from "./ExamNight";
import ShareSheet, { type Moment } from "./Share";
import { demoOn, setDemo, withDemo } from "./demo";
import { WEEK_ASK } from "./weekFix";
import { aevosLocal, resolveGo, type AevosTo } from "../aevosGo";
import { changesFile, fileAsk, forMaker } from "../makeAsk";
import { asksWhatHeDoes, guideFor, offered } from "../../main/aevosGuide";
import WeekPanel from "./WeekPanel";
import { useCopy } from "../useCopy";
import { useMonth } from "../useMonth";
import AccountCard, { connectGoogle, DeleteAccount, MonthBar, MonthNote, type Acct } from "./AccountCard";
import TodayCard, { useToday } from "./TodayCard";
import { DEFAULT_KOKORO_VOICE, KOKORO_VOICES } from "../../main/models";
import type { WorkItem } from "../../main/work";
import type { LibItem, Note } from "../kit/types";
import type { Moment as MiloMoment } from "../newmilo/moments";
import { chatDriver, dueLook, keptLine, noteGone, ROOM_LINE, type Driver } from "./base/chatDriver";
import { newChatId, putRight, settle, takeIn, tidy } from "../../main/chatShape";
import type { ChatSay } from "../../main/chatSync";
import { nowId, removedIds } from "../../main/classMerge";
import { answersTest, asksTest, clockAhead, classIn, classOfChat, findChats, followClasses, forgotNow, ownWords, whole, type ChatMsg, type PastChat } from "./base/chats";
import { freshWork, forClass, toolWords, seaWords, workLine, type Tool, type ToolGroup } from "./base/data";
import Scene, { dropFor, unitFor } from "./base/Scene";
import Rich, { isRich } from "./base/Rich";
import { endedWords, onlyTeach } from "./base/data";
import FriendsPage, { type Screen } from "./base/FriendsPage";
import type { Job, JobDone } from "./base/Room";
import WeekDays, { weekSpan } from "./base/WeekDays";
import { AddDate, DueMore } from "./base/AddDate";
import { dueNow, type Due } from "./base/dueList";
import type { DueSaid } from "../../main/dueStore";
import ClassMenu from "./base/ClassMenu";
import ClassTop, { NO_SCHOOL, inOrder, whenDue } from "./base/ClassTop";
import Finder from "./base/Finder";
import { isLesson, keepAsNote, MadeCard, madeToNote, Ways, type Way } from "./base/Made";
import { classNamed, jobStop, keepPapers, readMade, rowsOf, type Made, type Row, type Shelf } from "./base/madeList";
import { useAttach } from "./base/Attach";
import VoicePage from "./base/VoicePage";
import PhoneCard, { FromPhone } from "./base/PhoneCard";
import { OPENED } from "./base/phoneRun";
import { usePhone } from "./base/usePhone";
import { AskBox, ForClass, Greeting, Icon as BaseIcon, LibraryPage, NextDue, type Opened, Rooms, Side, ToolsPage, type HomeLine, type Kind, type Place } from "./base/Shell";
import { classOfName, dueLine, dueTrouble, examSoon, feedOfPortal, gradeOfName, notAboutFiles, schoolUrl, stepsAfterLeaving, talkWords } from "./base/homeLogic";
import FirstStage, { FirstBar, FirstList, FirstTry, useFirst } from "./base/First";
import { going, PHOTO_ASK, SAY, shortName, typedClass, type Choice } from "./base/firstLogic";
import { outOfAI } from "../../main/limitWords";
import { useBaseSaid } from "./base/useBase";
import "./base/base.css";
import "./base/look.css";

// Home base talks to the Mac through M. In demo mode, reads come from a labeled sample student instead.
const DEMO = demoOn();
const M: Window["milo"] = DEMO ? withDemo(window.milo) : window.milo;

type Klass = { id: string; name: string; code: string; subject: string; color: string };
type Grade = { name: string; grade: number | null };
type Msg = ChatMsg;
type Chat = PastChat;
type Step = { text: string; at: number; state: "done" | "doing"; /** only "Thinking it over": gone the moment he answers */ wait?: true };
type View = "today" | "chat" | "class" | "did" | "settings" | "milo" | /* the new Home base only: */ "home" | "tools" | "library" | "voice" | "friends";

const DAY = 86400e3;
const GOOGLE_WAIT = "Finish signing in with Google in your browser.";
const mono = "ui-monospace, 'SF Mono', Menlo, monospace";
const dotFor = (c?: Klass | null) => c?.color ?? "#6E6E78";
const pct = (n: number | null | undefined) => (n == null ? "—" : n.toFixed(1));
const whenShort = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  const days = Math.floor((new Date(d.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / DAY);
  if (days <= 0) return "TODAY";
  if (days === 1) return "TMRW";
  if (days < 7) return d.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase();
  return "NEXT";
};
const timeOf = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");
const hoursUntil = (iso?: string) => (iso ? Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 3600e3)) : null);
const keptPapers = (): Parameters<typeof keepPapers>[0] => {
  try {
    const l = JSON.parse(localStorage.getItem("milo.home.papers") || "[]") as unknown;
    return Array.isArray(l) ? l.filter((x) => x && typeof x.id === "string" && typeof x.title === "string") : [];
  } catch {
    return [];
  }
};
const loadChats = (): Chat[] => {
  try {
    return JSON.parse(localStorage.getItem("milo.home.chats") || "[]");
  } catch {
    return [];
  }
};
let KEEP = 400; // (Library can search them: they used to be gone after 60)
const saveChats = (c: Chat[]) => {
  try {
    localStorage.setItem("milo.home.chats", JSON.stringify([...c].sort((a, b) => b.at - a.at).slice(0, KEEP)));
  } catch {
    // full: the oldest ones go, never the newest
    if (KEEP > 20) (KEEP = Math.floor(Math.min(KEEP, c.length) * 0.9)), saveChats(c);
  }
};

const I = {
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </>
  ),
  cal: (
    <>
      <rect x="3.5" y="4.5" width="17" height="16" rx="3" />
      <path d="M3.5 9.5h17M8 3v3M16 3v3" />
    </>
  ),
  chat: <path d="M4 5.5h16v10H9l-5 4z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  ),
  clip: <path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.1-8.1a3.3 3.3 0 0 1 4.7 4.7l-8.1 8.1a1.7 1.7 0 0 1-2.4-2.4l7.5-7.5" />,
  screen: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  stop: <rect x="7" y="7" width="10" height="10" rx="1.5" />,
  star: <path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.3l6-.7z" />,
};
const Ico = ({ d, size = 16, w = 1.8 }: { d: JSX.Element; size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

/** Under each of his messages: copy it, and a word on how that went. */
function CopyLine({ text }: { text: string }) {
  const [said, copying] = useCopy();
  return (
    <div className="hb-tools" style={said ? { opacity: 1 } : undefined}>
      <button className="hb-ico" aria-label="Copy" onClick={() => void copying(() => navigator.clipboard.writeText(text))}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V5h10" />
        </svg>
      </button>
      <small className="hb-muted" role="status" style={{ alignSelf: "center" }}>{said}</small>
    </div>
  );
}

export default function HomeApp() {
  const [portal, setPortal] = useState(() => localStorage.getItem("milo.portal") || (DEMO ? "demo.school.edu" : ""));
  /** the new Home base (pref newHome). Everything below is shared; only what is drawn differs. */
  const { on: base, known: baseSaid } = useBaseSaid();
  const [view, setView] = useState<View>(base ? "home" : "today");
  useEffect(() => setView((v) => (base ? (v === "today" ? "home" : v) : v === "home" || v === "tools" || v === "library" || v === "voice" ? "today" : v)), [base]);
  const [classId, setClassId] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<null | "cmdk" | "voice">(null);
  const [live, setDue] = useState<Due[] | null>(null); // what this Mac read from the school
  // items D2L's list left out because their turn-in status was still being read (main's `pending`): the list is not
  // whole, so no count, "Nothing due" or "all caught up" until the full list (milo:d2l-due-later) lands
  const [duePending, setDuePending] = useState(0);
  /** The items whose status D2L was still reading when the list answered (covers.checking): no class page says
   *  "Nothing due" while one of its items is among them. */
  const [dueChecking, setDueChecking] = useState<{ title: string; course: string }[]>([]);
  /** The read whose full list is still to come (main's "milo:d2l-due-later"), by when it started: an older full list
   *  never replaces what a newer load already showed. */
  const dueLaterFor = useRef<number | null>(null);
  const dueLoadAt = useRef(0);
  // "Milo, what's next?": the week planner panel (opened from Today, chat, or the desktop frog)
  // the frog's "Fix it" on a checkup heads-up opens Settings, where the checkup list is
  useEffect(() => {
    const go = () => {
      try {
        const t = Number(localStorage.getItem("milo.openToday") || 0);
        if (Date.now() - t < 30e3) {
          localStorage.removeItem("milo.openToday");
          setView("today");
        }
      } catch {
        /* ignore */
      }
    };
    go();
    window.addEventListener("storage", go); // Home base already open: the frog's "Fix it" still brings you to Today
    window.addEventListener("focus", go);
    return () => {
      window.removeEventListener("storage", go);
      window.removeEventListener("focus", go);
    };
  }, []);
  const [weekOpen, setWeek] = useState(() => {
    try {
      const t = Number(localStorage.getItem("milo.openWeek") || 0);
      localStorage.removeItem("milo.openWeek");
      return Date.now() - t < 30e3;
    } catch {
      return false;
    }
  });
  const [liveErr, setDueErr] = useState<string | null>(null);
  // the dates they typed and what they ticked off, on any device, and what another Mac read (src/main/dueStore.ts)
  const [dueSaid, setDueSaid] = useState<DueSaid | null>(null);
  useEffect(() => {
    if (DEMO || !base) return;
    let was: string[] = [];
    const read = () => void M.due.do({ do: "list" }).then((r) => {
      if (was.some((k) => !r.said.ticked.includes(k))) void loadDueRef.current(); // (not done after all: the school's list has it again)
      was = r.said.ticked;
      setDueSaid(r.said);
    }, () => {});
    read();
    return M.due.onChange(read);
  }, [base]);
  const { due, err: dueErr } = useMemo(() => dueNow(live, liveErr, dueSaid, Date.now()), [live, liveErr, dueSaid]);
  const [classes, setClasses] = useState<Klass[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [acts, setActs] = useState<MiloActivity[]>([]);
  const [job, setJob] = useState<MiloJob | null>(null);
  const [paper, setPaper] = useState<{ stage: string; text: string; url?: string; step?: number; of?: number; what?: string } | null>(null);
  const [lecture, setLecture] = useState<{ course: string; startedAt: number } | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  /** he is answering homework on the student's screen right now (the overlay tells us) */
  const [sweep, setSweep] = useState<{ done: number; of: number } | null>(null);
  const [chats, setChats] = useState<Chat[]>(() => loadChats().map(tidy));
  const [chatId, setChatId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [toast, setToast] = useState<MiloActivity | null>(null);
  const [now, setNow] = useState(Date.now());
  const [voiceLines, setVoiceLines] = useState<{ who: "you" | "milo"; text: string }[]>([]);
  const [google, setGoogle] = useState<{ connected: boolean; email: string | null } | null>(null);
  const [d2l, setD2l] = useState<{ ok: boolean; via?: string } | null>(null);
  const [address, setAddress] = useState(() => SCHOOLS.find((s) => s.id === readSchool()?.id)?.d2l ?? ""), [schoolSay, setSchoolSay] = useState("");
  const [trying, setTrying] = useState(false); // asked D2L again, by a click
  const [monthSay, setMonthSay] = useState(""); // 75, 90 and 100% of the month's AI, said once each
  const [notice, setNotice] = useState(""); // something they clicked didn't work: said once, over the page
  const [online, setOnline] = useState(() => navigator.onLine);
  const [welcomed, setWelcomed] = useState(() => !!localStorage.getItem("milo.home.welcomed"));
  const [outfit, setOutfitState] = useState<FrogOutfit>(() => readGrowth().outfit);
  const [didFilter, setDidFilter] = useState<"all" | "undo" | MiloActivity["kind"]>("all");
  const [didSel, setDidSel] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareFirst, setShareFirst] = useState<string | null>(null);
  const [paused, setPaused] = useState<MiloPause | null>(null);
  const [perms, setPerms] = useState<{ mic: boolean; screen: boolean; hands: boolean } | null>(null);
  const [mems, setMems] = useState<string[] | null>(null);
  const [teach, setTeach] = useState("");
  const [prefs, setPrefsState] = useState<MiloPrefs | null>(null);
  const [acct, setAcct] = useState<Acct | null>(null);
  /** Why connecting Google didn't work. */
  const [googleMsg, setGoogleMsg] = useState("");
  const [googleBusy, setGoogleBusy] = useState(false);
  const joinGoogle = async () => {
    setGoogleMsg("");
    setGoogleBusy(true);
    setGoogleMsg(await connectGoogle(M));
    setGoogleBusy(false);
    void M.google.status().then(setGoogle).catch(() => {});
  };
  const [showAll, setShowAll] = useState(false);
  const [examNotes, setExamNotes] = useState<{ id: string; title: string; course: string; body: string; created: number }[]>([]);
  const [examSets, setExamSets] = useState(0);
  const [levelUp, setLevelUp] = useState<number | null>(null);
  const [levelFrom, setLevelFrom] = useState(1);
  const seenActs = useRef<string>("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // ---------------- data ----------------
  const loadDue = useCallback(async () => {
    if (!portal) return setDueErr("setup");
    const started = Date.now();
    const r = await M.d2lDue(portal).catch(() => null);
    if (r && r.ok) {
      if (started < dueLoadAt.current) return; // a newer load already answered
      dueLoadAt.current = started;
      // a quiz that only says when it closes (closing) is work too
      setDue([...r.items, ...(r.closing ?? [])]);
      setDuePending(r.pending ?? 0); // a cut list (items still being read) is never taken as the whole list
      setDueChecking(r.covers?.checking ?? []);
      dueLaterFor.current = (r.pending ?? 0) > 0 ? started : null; // its full list follows on onD2lDueLater
      setDueErr(null);
      void M.home.grades(portal).then(setGrades); // D2L is answering: make sure the grades are there too (cached = instant)
    } else setDueErr(r && !r.ok && r.signin ? "signin" : "offline");
  }, [portal]);
  // the full list, once the status reads the first answer didn't wait for are over
  useEffect(
    () =>
      M.onD2lDueLater?.((r) => {
        // only the full list of the newest load still waiting for one: an older full list (a load since answered whole,
        // or another read's) never overwrites a newer load
        if (dueLaterFor.current == null || dueLaterFor.current < dueLoadAt.current) return;
        dueLaterFor.current = null;
        setDue([...(r.items as Due[]), ...((r.closing ?? []) as Due[])]);
        setDuePending(r.pending ?? 0);
        setDueChecking(r.covers?.checking ?? []);
      }),
    []
  );
  useEffect(() => {
    void loadDue();
    void M.kit.classes().then((s: { classes?: Klass[] }) => setClasses(s?.classes ?? []));
    if (portal) void M.home.grades(portal).then(setGrades);
    void M.activity.list().then((a) => {
      setActs(a);
      seenActs.current = a[0]?.id ?? "";
    });
    void M.lecture.now().then((l) => l && setLecture({ course: l.course, startedAt: l.startedAt }));
    void M.google.status().then((g) => setGoogle(g));
    if (portal) void M.d2lCheck(portal).then((c) => setD2l({ ok: c.ok, via: c.via }));
    const t = window.setInterval(() => setNow(Date.now()), 30e3);
    const g = window.setInterval(() => portal && void M.home.grades(portal).then(setGrades), 10 * 60e3);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const d = window.setInterval(() => void loadDue(), 10 * 60e3);
    return () => {
      window.clearInterval(t);
      window.clearInterval(g);
      window.clearInterval(d);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [loadDue, portal]);

  // Milo's live work, from the same agent as the frog
  useEffect(() => {
    const offs = [
      M.activity.onChange(() =>
        void M.activity.list().then((a) => {
          setActs(a);
          const fresh = a.find((x) => x.id !== seenActs.current && x.canUndo && Date.now() - x.at < 20e3);
          if (a[0]) seenActs.current = a[0].id;
          if (fresh) setToast(fresh);
        })
      ),
      M.onJob((j) => {
        setJob(j);
        const doing = j.steps.find((s) => s.status === "doing" || s.status === "retrying");
        if (doing) addStep(doing.do.split("\n")[0]);
        if (["done", "needs_you", "stuck", "stopped", "failed"].includes(j.status)) finishSteps(j.status === "done" ? j.summary || "Done" : j.question || endedWords(j.status));
      }),
      M.onPaperProgress((p) => {
        setPaper(p.stage === "done" || p.stage === "error" ? null : p);
        if (p.quiet) return; // (a file in the chat: the chat says how it ended)
        if (p.stage === "done") finishSteps("Paper finished");
        else if (p.stage !== "error") addStep(p.text);
      }),
      M.onTaskStep((s) => (s.action === "note" ? s.say && setMonthSay(s.say) : s.say && addStep(s.say))), // (a note: where this month's AI stands)
      M.home.onEcho((e) => {
        if (e.kind === "said") {
          const text = String(e.payload ?? "");
          const moved = goLine.current.text === text && Date.now() - goLine.current.at < 20e3; // ("Here's your week." is said, never kept in a chat)
          // (to the chat it was asked in, wherever they are by now)
          const made = newMade.current; // (what he just made comes right before the line about it)
          newMade.current = null;
          if (text && !moved) appendToChat({ role: "milo", text, at: Date.now(), ...(made ? { made } : {}) }, made && madeFor.current !== undefined ? madeFor.current : Date.now() - askedAt.current < 20 * 60_000 ? askedIn.current : null);
          if (made && document.hasFocus() && (showMade.current || (!askedIn.current && onView.current !== "friends"))) setView("chat"); // (asked out loud, or for the chat: it is shown)
          setSteps((s) => (s.every((x) => x.wait) ? [] : s));
          setVoiceLines((v) => [...v.slice(-4), { who: "milo", text }]);
        } else if (e.kind === "at_it") {
          setAtIt(!!(e.payload as { on?: boolean } | null)?.on);
        } else if (e.kind === "mic") {
          setMic(String((e.payload as { as?: string } | null)?.as ?? ""));
        } else if (e.kind === "open_work") {
          const id = String(e.payload ?? "");
          setOpened(id ? { kind: "homework", id } : null);
          setView("library");
        } else if (e.kind === "whole") {
          // his whole answer, in place of the first lines of it that came while he was still writing
          const text = String(e.payload ?? "").trim(), id = Date.now() - askedAt.current < 20 * 60_000 && askedIn.current ? askedIn.current : chatIdRef.current;
          if (text && id && id === heardFor.current) wroteFor.current.push({ role: "milo", text, at: Date.now() }); // (the last one counts)
          if (text && id) editChats((all) => all.map((c) => (c.id === id ? { ...c, at: Date.now(), messages: whole(c.messages, text, Date.now()) } : c)));
          setSteps((s) => (s.every((x) => x.wait) ? [] : s));
        } else if (e.kind === "made") {
          const p = e.payload as { run?: number; show?: boolean } | null;
          newMade.current = readMade(e.payload);
          showMade.current = !!p?.show;
          madeFor.current = p?.run ? makingIn.current.get(p.run) : undefined;
          setMadeN((n) => n + 1);
        } else if (e.kind === "making") {
          const run = Number((e.payload as { run?: number } | null)?.run) || 0;
          if (run >= 1e6) (filesOn.current.add(run), runChat.current.set(run, (e.payload as { chat?: string | null }).chat || (document.hasFocus() ? chatIdRef.current : null))); // (asked out loud: the chat its line went in)
          if (run) makingIn.current.set(run, Date.now() - askedAt.current < 20 * 60_000 ? askedIn.current : null);
        } else if (e.kind === "files_stop") {
          filesOn.current.clear();
          finishSteps("Stopped");
        } else if (e.kind === "file_say") {
          // about a file: into the chat it was asked in, however long it took and wherever they are now
          const p = e.payload as { text?: string; chat?: string | null; run?: number; how?: string; more?: boolean; made?: unknown } | null, made = readMade(p?.made), into = p?.chat || (p?.run ? runChat.current.get(p.run) : chatIdRef.current) || null;
          if (p?.run) filesOn.current.delete(p.run);
          if (p?.how && !p.more) finishSteps(p.how, into);
          else if (!p?.run) setSteps((s) => s.filter((x) => !x.wait));
          if (!into && made) (setChatId(null), (chatIdRef.current = null)); // (no chat asked for it: one of its own, never the end of another)
          if (p?.text && (into || made)) appendToChat({ role: "milo", text: String(p.text), at: Date.now(), ...(made ? { made } : {}) }, into);
          if (made) setMadeN((n) => n + 1);
          if (made && !into && document.hasFocus() && onView.current !== "friends") setView("chat"); // (asked out loud, with no chat open: a new one holds it)
          if (p?.text) setVoiceLines((v) => [...v.slice(-4), { who: "milo", text: String(p.text) }]);
        } else if (e.kind === "screen_stop") {
          const id = Number((e.payload as { id?: number } | null)?.id) || 0;
          jobStop.at = Date.now();
          setScreenJob((j) => (j?.id === id ? null : j));
        } else if (e.kind === "screen_do") {
          const p = e.payload as { id: number; how: "ask"; text: string; keep?: boolean } | null;
          if (p?.id && p.text !== undefined) setScreenJob({ id: p.id, k: "ask", how: p.how, text: String(p.text), keep: !!p.keep });
        } else if (e.kind === "put_up") {
          const p = e.payload as { id: number; made?: unknown; title?: string; text?: string; classId?: string | null } | null, made = readMade(p?.made);
          if (p?.id) putOnScreen.current(p.classId ?? made?.classId ?? null, made ? { id: p.id, k: "put", made } : { id: p.id, k: "words", title: String(p.title ?? "From Milo"), text: String(p.text ?? "") });
        } else if (e.kind === "progress") {
          const t = String(e.payload ?? ""); // "" = it's over
          setSteps((s) => (t ? (s.length ? s : [{ text: t, at: Date.now(), state: "doing", wait: true }]) : s.filter((x) => !x.wait)));
        } else if (e.kind === "step") {
          addStep(String(e.payload ?? ""));
        } else if (e.kind === "ended") {
          const p = e.payload as { how?: string; research?: boolean } | null;
          if (p?.research) setLookingUp(false);
          finishSteps(p?.how || "Done", p?.research ? researchIn.current : askedIn.current); // every task closes its steps, however it went
        } else if (e.kind === "research") {
          researchIn.current = askedIn.current;
          setLookingUp(true);
          localStorage.setItem("milo.researchIn", askedIn.current ?? ""); // (Home base closed and opened again meanwhile)
          // it takes a minute: its report goes where it was asked, wherever they are by then
        } else if (e.kind === "report") {
          appendToChat({ role: "milo", text: String(e.payload ?? ""), at: Date.now() }, researchIn.current);
          setLookingUp(false);
        } else if (e.kind === "heard") {
          const text = String(e.payload ?? "");
          askedIn.current = null; // said out loud: whatever chat is open
          setVoiceLines((v) => [...v.slice(-4), { who: "you", text }]);
          if (document.hasFocus() && !chatIdRef.current && onClass.current) startIn.current = onClass.current; // (asked out loud on a class page: a chat of that class)
          if (document.hasFocus()) appendToChat({ role: "user", text, at: Date.now() });
        } else if (e.kind === "week") {
          setView("today");
          setWeek(false);
          window.setTimeout(() => setWeek(true), 0);
        } else if (e.kind === "where") {
          setScreenOut(!!(e.payload as { out?: boolean } | null)?.out);
          setAsked((n) => n + 1); // every question gets an answer, even "nothing changed"
        } else if (e.kind === "sweep") {
          const p = e.payload as { on: boolean; done?: number; of?: number };
          setSweep(p?.on ? { done: Number(p.done) || 0, of: Number(p.of) || 0 } : null);
        } else if (e.kind === "lecture") {
          const p = e.payload as { on: boolean; course?: string; startedAt?: number };
          setLecture(p.on ? { course: p.course ?? "", startedAt: p.startedAt ?? Date.now() } : null);
        }
      }),
    ];
    return () => offs.forEach((o) => o());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Drawn and listening: if Milo opened this window to go somewhere in it, he tells it where now (App.tsx tellAevos)
  // (the real bridge, in the demo too: these two are the app's own)
  useEffect(() => window.milo.home.onEcho((e) => (e.kind === "go" ? tripRef.current(e.payload) : e.kind === "go_line" && (goLine.current = { text: String(e.payload ?? ""), at: Date.now() }))), []);
  useEffect(() => window.milo.home.action({ kind: "ready" }), [base]);
  useEffect(() => {
    void M.pause.get().then(setPaused);
    return M.pause.onChange(setPaused);
  }, []);
  useEffect(() => {
    if (view !== "settings") return;
    void M.perms().then(setPerms);
    void M.memories().then(setMems);
    void M.prefs.get().then(setPrefsState);
    void M.account().then(setAcct);
  }, [view]);
  useEffect(() => M.onAccountChange(() => void M.account().then(setAcct)), []);
  useEffect(() => void (base && M.account().then(setAcct, () => {})), [base]); // (a guest is offered to sign in where it helps)
  const setPref = (p: Partial<MiloPrefs>) => void M.prefs.set(p).then((n) => (n ? setPrefsState({ ...n }) : setNotice("I couldn't save that. Try again.")), () => setNotice("I couldn't save that. Try again."));
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 8000);
    return () => window.clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // ---------------- live steps ----------------
  const addStep = (text: string) =>
    setSteps((s) => {
      const t = text.trim().replace(/…$/, "");
      if (!t || s[s.length - 1]?.text === t) return s;
      return (stepsRef.current = [...s.filter((x) => !x.wait).map((x) => ({ ...x, state: "done" as const })), { text: t, at: Date.now(), state: "doing" as const }].slice(-12));
    });
  const stepsRef = useRef<Step[]>([]);
  stepsRef.current = steps;
  const finishSteps = (summary: string, into: string | null = askedIn.current) => {
    const n = stepsRef.current.filter((x) => !x.wait).length; // (read once: React may run a state update twice)
    stepsRef.current = [];
    setSteps([]);
    if (n) appendToChat({ role: "work", text: `${n} step${n > 1 ? "s" : ""} · ${summary}`, at: Date.now() }, into);
  };
  const working = !!(paper || lecture || (job && ["planning", "running", "checking"].includes(job.status)) || steps.some((s) => s.state === "doing" && now - s.at < 45e3));

  /** Connect, or sign in again. With no school yet: the place in Settings where its address goes. */
  const connectSchool = () => {
    if (portal) return M.openUrl(portal.startsWith("http") ? portal : `https://${portal}`), void window.setTimeout(() => void loadDue(), 45e3);
    if (base) return addClass("school"); // (the same card as in their first minutes: the school's own page opens beside it)
    setView("settings");
    window.setTimeout(() => (document.getElementById("hb-school")?.scrollIntoView({ block: "center" }), document.getElementById("hb-school")?.focus()), 80);
  };
  const lineUp = (at: string) => M.classesSync(at).then(() => M.kit.classes()).then((s: { classes?: Klass[] }) => setClasses(s?.classes ?? []), () => {});
  const connectTo = async () => {
    const url = schoolUrl(address);
    if (!url) return setSchoolSay("That doesn't look like a school's D2L address. It's the page where you sign in to D2L.");
    try {
      localStorage.setItem("milo.portal", url); // (Milo on the screen hears this too)
    } catch {
      /* this time only */
    }
    setSchoolSay("Checking");
    setDueErr(null);
    setPortal(url);
    const c = await M.d2lCheck(url).catch(() => null);
    if (c) setD2l({ ok: c.ok, via: c.via });
    if (c?.ok) return void lineUp(url), setSchoolSay("Connected.");
    setSchoolSay("Sign in to D2L in Chrome and I'll pick it up.");
    M.openUrl(url);
    window.setTimeout(() => void loadDueRef.current(), 45e3);
  };
  const loadDueRef = useRef(loadDue);
  loadDueRef.current = loadDue;
  useEffect(() => {
    if (DEMO) return;
    const on = (e: StorageEvent) => e.key === "milo.portal" && setPortal(e.newValue ?? ""); // (connected during his first hello, or in his morning card)
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const tryAgain = async () => {
    setTrying(true);
    await loadDue();
    setTrying(false);
  };

  // ---------------- chats ----------------
  const [atIt, setAtIt] = useState(false), [lookingUp, setLookingUp] = useState(false); // he is at something, as the screen says; research is going
  const [knock, setKnock] = useState(false);
  useEffect(() => {
    if (!base) return;
    let t = 0, over = false;
    const look = async () => {
      const r = document.hidden ? null : await M.friends<{ rooms: { knock: string }[] }>({ do: "list" }).catch(() => null);
      if (over) return;
      if (r?.ok) setKnock(r.rooms.some((x) => x.knock));
      // (not switched on, or no room yet: hardly ever)
      t = window.setTimeout(() => void look(), r && (!r.ok || !r.rooms.length) ? 120_000 : 15_000); // (looked at again at once when they step out of Friends)
    };
    if (view !== "friends") void look(); // (that page looks for itself)
    return () => ((over = true), window.clearTimeout(t));
  }, [base, view === "friends"]);
  const [inRoom, setInRoom] = useState(false); // a room is open: it gets the whole width
  const [mic, setMic] = useState(""); // his mic is on: "talk" (one request), "handsfree", "class"
  const researchIn = useRef<string | null>(localStorage.getItem("milo.researchIn") || null);
  const askedIn = useRef<string | null>(null); // the chat the last request was typed in
  const askedAt = useRef(0);
  const makingIn = useRef(new Map<number, string | null>()), madeFor = useRef<string | null | undefined>(undefined), showMade = useRef(false); // the chat each thing he is making was asked in
  const runChat = useRef(new Map<number, string | null>());
  const filesOn = useRef(new Set<number>()); // the files he is making right now
  const outNow = useRef(false);
  const busyNow = useRef(false); // he is at work on something: it can take a while
  /** Typed or clicked in this chat, now. If nothing at all comes back, they are told, instead of looking at their own words. */
  const asking = (id: string | null, wait = 100_000) => {
    askedIn.current = id;
    const at = (askedAt.current = Date.now());
    window.setTimeout(() => {
      const c = loadChats().find((x) => x.id === id), last = c?.messages[c.messages.length - 1];
      if (askedAt.current === at && last?.role === "user" && !busyNow.current) appendToChat({ role: "milo", text: "I didn't get an answer to that one. Try again, or say it another way.", at: Date.now() }, id);
    }, wait);
  };
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const chatIdRef = useRef<string | null>(null);
  chatIdRef.current = chatId;
  /** While something from their phone runs: its chat, and what Milo wrote in it here (base/phoneRun.ts). */
  const heardFor = useRef<string | null>(null), wroteFor = useRef<Msg[]>([]);
  /** `into`: the chat this belongs to, when it was asked a while ago and they may be in another one by now. */
  const startIn = useRef<string | null>(null); // the class page a new chat is started from
  const appendToChat = (m: Msg, into?: string | null) => {
    // Pick the chat first (outside the state update, which React may run twice)
    if (into && !chatsRef.current.some((c) => c.id === into) && !loadChats().some((c) => c.id === into)) return; // (they deleted that chat meanwhile)
    let id = into || chatIdRef.current;
    let fresh: Chat | null = null;
    if (!id) {
      if (m.role !== "user" && !m.made) return; // Milo talking to the frog, with no Home chat open: not a new chat
      id = newChatId();
      chatIdRef.current = id;
      setChatId(id);
      fresh = { id, title: (m.made?.title ?? m.text).replace(/ \(for [^()]+\)$/, "").slice(0, 60), classId: startIn.current ?? m.made?.classId ?? classIn(m.text, classes), at: Date.now(), messages: [] };
      startIn.current = null; // for this one only
    }
    const target = id;
    if (m.role === "milo" && heardFor.current === target) wroteFor.current.push(m);
    setChats((all) => {
      const list = fresh && !all.some((c) => c.id === target) ? [fresh, ...all] : all;
      const next = list.map((c) => (c.id === target ? settle(c === fresh ? undefined : c, { ...c, at: Date.now(), messages: [...c.messages, m] }, Date.now(), clockAhead()) : c));
      saveChats(next);
      return next;
    });
  };
  /** Every change they make to their chats goes through here: it is written down so the other devices can follow (chatShape.ts). */
  const editChats = (f: (all: Chat[]) => Chat[]) =>
    setChats((all) => {
      const was = new Map(all.map((c) => [c.id, c])), next = f(all).map((c) => settle(was.get(c.id), c, Date.now(), clockAhead())), left = new Set(next.map((c) => c.id));
      noteGone(all.filter((c) => !left.has(c.id)).map((c) => c.id));
      saveChats(next);
      return next;
    });
  // ---- the same chats on every device they sign in on (base/chatDriver.ts, src/main/chatSync.ts) ----
  const [kept, setKept] = useState<ChatSay["state"] | "">(""), [noRoom, setNoRoom] = useState(false);
  const stay = useRef<{ id: string; n: number } | null>(null); // something came in from another device while they were reading further up: the page stays where it is
  /** The class list as it is in all of their devices now, and what goes along with a class that got another id (src/main/classMerge.ts). */
  const [classAka, setClassAka] = useState<Record<string, string>>({}), [classOff, setClassOff] = useState<string[]>([]);
  const followAka = (aka: Record<string, string>, off: string[]) =>
    setChats((all) => {
      const next = followClasses(all, aka, off);
      if (next !== all) saveChats(next);
      return next;
    });
  const lineUpClasses = async () => {
    const s = await M.kit.classes().catch(() => null);
    if (!s) return;
    const aka = s.aka ?? {}, off = removedIds(s);
    setClasses(s.classes);
    setClassAka(aka);
    setClassOff(off);
    followAka(aka, off);
    setClassId((id) => (id ? nowId(aka, id) : id));
    if (onClass.current && !s.classes.some((c) => c.id === nowId(aka, onClass.current!))) setView("home"); // (removed on another device)
  };
  const driver = useRef<Driver | null>(null), looks = useRef({ used: 0, last: 0 });
  useEffect(() => {
    if (!base) return;
    const d = (driver.current = chatDriver({
      ask: (a) => M.syncExchange("chat", a),
      chats: () => chatsRef.current,
      room: () => ({ most: KEEP, oldest: chatsRef.current.length >= KEEP ? [...chatsRef.current].sort((a, b) => b.at - a.at)[KEEP - 1].at : 0 }),
      state: (s, full) => (setKept(s), setNoRoom(full)),
      clock: (ahead) =>
        setChats((all) => {
          const next = putRight(all, Date.now() + ahead, ahead);
          if (next !== all) saveChats(next);
          return next;
        }),
      take: (down, gone, done) => {
        const end = endRef.current?.getBoundingClientRect().top, open = chatIdRef.current;
        const up = !!open && end !== undefined && end > window.innerHeight + 80; // (reading further up)
        const left = chatsRef.current.filter((c) => !gone.includes(c.id)), files = chatsRef.current.filter((c) => gone.includes(c.id)).flatMap((c) => c.files?.map((f) => f.id) ?? []).filter((id) => !left.some((c) => c.files?.some((f) => f.id === id)));
        if (files.length) void M.friends({ do: "file_drop", ids: files }).catch(() => {});
        setChats((all) => {
          const next = takeIn(all, down, gone), n = next.find((c) => c.id === open)?.messages.length;
          if (next !== all) saveChats(next);
          if (up && n && n !== all.find((c) => c.id === open)?.messages.length) stay.current = { id: open!, n };
          window.setTimeout(done, 0);
          return next;
        });
        if (open && gone.includes(open)) {
          // (what they were typing stays in the box)
          setChatId(null);
          chatIdRef.current = null;
          setNotice("That chat was deleted on another device.");
        }
      },
    }));
    const look = () => ((looks.current.last = Date.now()), void d.now()), back = () => ((looks.current.used = Date.now()), look()), shown = () => document.visibilityState === "visible" && look();
    look();
    const t = window.setInterval(() => document.visibilityState === "visible" && dueLook(Date.now(), looks.current, document.hasFocus()) && look(), 5e3);
    window.addEventListener("focus", back);
    window.addEventListener("online", look);
    document.addEventListener("visibilitychange", shown);
    const offNow = M.onSyncNow((changed) => {
      look();
      if (changed.includes("library")) setMadeN((x) => x + 1);
      if (changed.includes("classes")) void lineUpClasses();
    });
    void lineUpClasses();
    return () => (d.stop(), window.clearInterval(t), window.removeEventListener("focus", back), window.removeEventListener("online", look), document.removeEventListener("visibilitychange", shown), offNow());
  }, [base]);
  // (something changed, here or there: look often again for a while)
  useEffect(() => {
    if (chats.some((c) => c.classId && (classAka[c.classId] || classOff.includes(c.classId)))) followAka(classAka, classOff); // (one that came in just now, from a device that hasn't heard yet)
  }, [chats, classAka, classOff]);
  useEffect(() => ((looks.current.used = Date.now()), driver.current?.changed()), [chats]);
  const chat = chats.find((c) => c.id === chatId) ?? null;
  /** `tool`: one of his tools was clicked. It is never a question about the files this chat already has. `phone`: they sent it from
   *  their iPhone, and this is the name of their message there: what is typed or attached in the box here has nothing to do with it. */
  const send = (raw: string, tool?: unknown, phone?: string) => {
    const text = raw.trim(), typed = draft, filesHere = phone ? 0 : files.list.length;
    /** their line, once: it may have come in with the chat already */
    const said = () => void (phone && chatsRef.current.some((c) => c.id === chatIdRef.current && c.messages.some((m) => m.id === phone)) ? (askedAt.current = Date.now()) : appendToChat({ ...(phone ? { id: phone } : {}), role: "user", text, at: Date.now() }));
    if (phone) window.setTimeout(() => setDraft(typed), 0); // (what they were typing here stays in the box)
    /** it opens something here and says nothing in the chat: their phone hears that it did */
    const opened = () => void (phone && (said(), appendToChat({ role: "milo", text: OPENED, at: Date.now() + 1 }, chatIdRef.current)));
    // "Is it practice, or does your teacher allow AI on it?" answered right under it: his, never the file reader's, and no page to open
    const toAsk = base && view === "chat" && answersTest(chatsRef.current.find((c) => c.id === chatIdRef.current)?.messages ?? [], text);
    const toHim = toAsk || (base && notAboutFiles(text, filesHere > 0)); // (the screen, the lecture, what's due: never a question about a file)
    if (base && filesHere && !toHim) return void sendWithFiles(text); // (a file on its own is a question too)
    if (!text) return;
    // "Want me to open it?" answered right under it: a yes opens it, a no is the end of it
    const l = base && !paused?.on && view === "chat" ? chatsRef.current.find((c) => c.id === chatIdRef.current)?.messages.filter((m) => m.role !== "work") ?? [] : [];
    const page = l.at(-1)?.role === "milo" && l.at(-2)?.role === "user" ? offered(l.at(-2)!.text, l.at(-1)!.text) : null;
    if (page && /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead|open it)(?: please)?[\s.!]*$/i.test(text)) return setDraft(""), opened(), goTo({ place: page });
    if (page && /^(?:no|nope|nah|not now|no thanks|never ?mind)[\s.!]*$/i.test(text)) return setDraft(""), said(), appendToChat({ role: "milo", text: "Okay.", at: Date.now() + 1 });
    // "open my library", "start a new chat in stats": he goes there, and no chat is made of it. (Two classes that fit: he asks, below)
    const go = base && !toAsk && !paused?.on ? aevosLocal(text, classes, { inHome: true }) : null;
    const trip = go ? resolveGo(go, { classes, chats: chatsRef.current }) : null;
    if (trip?.ok) return setDraft(""), opened(), goTo(trip.to);
    const makes = base && !toAsk && forMaker(text, chats.find((c) => c.id === (view === "chat" ? chatIdRef.current : null)), filesOn.current.size > 0 || steps.length > 0); // (made or changed: App.tsx filesHere, with this chat's files)
    const using = !go && !makes && !toHim && tool !== true && base && view === "chat" && !guideFor(text) && !asksWhatHeDoes(text) /* (about him, not about their files) */ ? chats.find((c) => c.id === chatIdRef.current)?.files : undefined;
    if (using?.length) return void askFiles(chatIdRef.current!, text, using, said);
    startIn.current = base && view === "class" ? classId : null;
    if (startIn.current) (setChatId(null), (chatIdRef.current = null)); // asked on a class page: a new chat of that class, not the end of an old one
    if (paused?.on) {
      setDraft("");
      setView("chat");
      said();
      appendToChat({ role: "milo", text: "I'm paused right now, so I'm not looking at your screen, listening, or doing anything. Turn me back on in Settings and ask again.", at: Date.now() + 1 });
      return;
    }
    if (WEEK_ASK.test(text)) {
      opened();
      startIn.current = null;
      setDraft("");
      setOverlay(null);
      setView("today");
      setWeek(false);
      window.setTimeout(() => setWeek(true), 0);
      return;
    }
    setDraft("");
    setView("chat");
    setOverlay(null);
    said();
    if (text.length > 40_000) appendToChat({ role: "milo", text: "That's very long, so I'm working with the first part of it (about 6,000 words). For all of it, add it as a file.", at: Date.now() + 1 });
    asking(chatIdRef.current);
    setSteps([]);
    M.home.route(text);
  };
  // ---- files from the Mac, in a chat ----
  const files = useAttach(M);
  const askFiles = async (id: string, text: string, using: { id: string; title: string }[], said?: () => void) => {
    const before = loadChats().find((c) => c.id === id)?.messages ?? [];
    setDraft("");
    setView("chat");
    setOverlay(null);
    if (said) said();
    else appendToChat({ role: "user", text, at: Date.now() }, id);
    if (paused?.on) return appendToChat({ role: "milo", text: "I'm paused right now. Turn me back on in Settings and ask again.", at: Date.now() + 1 }, id);
    asking(id, 150_000);
    const step = { text: using.length > 1 ? `Reading ${using.length} files` : `Reading ${using[0].title}`, at: Date.now(), state: "doing" as const, wait: true as const };
    setSteps([step]);
    // a file added on another device comes here first, and that is said
    const away = await M.friends<{ away: string[] }>({ do: "file_here", ids: using.map((f) => f.id) }).catch(() => null);
    if (away?.ok && away.away.length) {
      const coming = { ...step, text: away.away.length > 1 ? "Getting your files" : "Getting your file" };
      setSteps((s) => s.map((x) => (x === step ? coming : x)));
      const got = await M.friends<object>({ do: "file_get", ids: away.away }).catch(() => null);
      setSteps((s) => s.map((x) => (x === coming ? step : x)));
      if (!got?.ok) return setSteps((s) => s.filter((x) => x !== step)), appendToChat({ role: "milo", text: got?.text ?? "Couldn't get your file. Try again.", at: Date.now() }, id);
    }
    const run = -Date.now(); // (he can be stopped for as long as it takes)
    filesOn.current.add(run);
    const r = await M.friends<{ text: string }>({ do: "file_ask", ids: using.map((f) => f.id), text, history: before.filter((m) => m.role !== "work").slice(-16).map((m) => ({ role: m.role, text: m.text })) }).catch(() => null);
    filesOn.current.delete(run);
    setSteps((s) => s.filter((x) => x !== step));
    if ((r as { stopped?: boolean } | null)?.stopped) return; // (whoever stopped him has said so)
    appendToChat({ role: "milo", text: r?.ok ? r.text : r?.text ?? "I couldn't answer that. Try again.", at: Date.now() }, id);
  };
  /** The files in the box become this chat's files: every question in it can use them. */
  const keeping = useRef(false);
  const sendWithFiles = async (text: string) => {
    if (keeping.current) return; // (Enter twice is one question)
    keeping.current = true;
    const at0 = view === "chat" ? chatIdRef.current : null; // (where it was asked, even if they look elsewhere while a scan is read)
    const list = await files.keep().finally(() => (keeping.current = false));
    if (!list) return; // (it says why, and the words stay in the box)
    const here = at0 && loadChats().some((c) => c.id === at0) ? at0 : null;
    const id = here ?? newChatId(), cls = view === "class" ? classId : null;
    const had = loadChats().find((c) => c.id === id)?.files ?? [], all = [...had, ...list.map((f, i) => ({ ...f, at: Date.now() + i }))].slice(-10);
    if (had.length + list.length > 10) void M.friends({ do: "file_drop", ids: [...had, ...list].slice(0, -10).map((f) => f.id) }).catch(() => {});
    const words = text || (list.length > 1 ? "What are these, and what matters most?" : `What matters most in ${list[0].title}?`), l = loadChats(), at = Date.now();
    const fresh: Chat | null = here ? null : { id, filesAt: at, title: words.slice(0, 60), classId: cls ?? classIn(`${text} ${list.map((f) => f.title).join(" ")}`, classes), at, messages: [], files: all };
    const put = (l: Chat[]): Chat[] => (fresh ? (l.some((c) => c.id === id) ? l : [fresh, ...l]) : l.map((c) => (c.id === id ? settle(c, { ...c, files: all, filesAt: at }, Date.now(), clockAhead()) : c)));
    saveChats(put(l)); // (written down now: the next lines read it there)
    setChats((now) => {
      const next = put(now);
      saveChats(next);
      return next;
    });
    chatIdRef.current = id;
    setChatId(id);
    if (!paused?.on && (fileAsk(words) || changesFile(words))) {
      // something to make from them, or to change in them
      (setDraft(""), setView("chat"), setOverlay(null), setSteps([]));
      appendToChat({ role: "user", text: words, at: Date.now() }, id);
      asking(id, 150_000);
      return void window.setTimeout(() => M.home.route(words), 60); // (once the chat is written down: that is where he looks for them)
    }
    void askFiles(id, words, all);
  };
  const [dropping, setDropping] = useState(false);
  useEffect(() => {
    // a file dropped beside the box does nothing, instead of opening itself in place of Aevos
    const stop = (e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => (window.removeEventListener("dragover", stop), window.removeEventListener("drop", stop));
  }, []);
  const newChat = () => {
    files.clear();
    startIn.current = null;
    setChatId(null);
    chatIdRef.current = null;
    setView(base ? "home" : "chat");
    setSteps((s) => (base ? stepsAfterLeaving(s, outNow.current, Date.now()) : [])); // (he is still at it: Home goes on saying so, with Stop)
    window.setTimeout(() => inputRef.current?.focus(), 50);
  };
  // ---- Milo goes somewhere in here for them (src/renderer/aevosGo.ts). Only moves: nothing is sent, changed or deleted. ----
  const onClass = useRef<string | null>(null);
  onClass.current = view === "class" ? classId : null;
  const goLine = useRef({ text: "", at: 0 });
  const lastTrip = useRef(0);
  /** The message box, ready to type in. A page that is still loading can draw the box again and drop the cursor, so it is put
   *  back for two seconds, unless they clicked into something else meanwhile. */
  const focusing = useRef(0);
  const focusBox = () => {
    window.clearInterval(focusing.current);
    const from = Date.now();
    let since = 0;
    focusing.current = window.setInterval(() => {
      const box = inputRef.current, at = document.activeElement, now = Date.now();
      const elsewhere = !!at && at !== box && /^(?:INPUT|TEXTAREA|SELECT)$/.test(at.tagName);
      if (elsewhere || now - from > 6000 || (since && now - since > 2000)) return window.clearInterval(focusing.current);
      if (!box?.isConnected || at === box) return;
      box.focus();
      since ||= now;
    }, 80);
  };
  const goTo = (to: AevosTo) => {
    setLibClass(null);
    const at = to.classId ?? (view === "class" ? classId : null); // ("start a new chat" on a class page: in that class)
    if (to.classId && !classes.some((c) => c.id === to.classId)) void M.kit.classes().then((s: { classes?: Klass[] }) => setClasses(s?.classes ?? []));
    window.clearInterval(focusing.current); // (somewhere without a box: nothing is put anywhere)
    setOverlay(null);
    setSteps((s) => s.filter((x) => !x.wait));
    if (!base) return; // (the look before the new Home: it is only brought to the front, as before)
    /** No chat open, and what they typed or attached stays in the box. */
    const clean = () => ((startIn.current = null), setChatId(null), (chatIdRef.current = null));
    switch (to.place) {
      case "class":
      case "new_chat":
        if (!at) return clean(), setView("home"), void focusBox();
        // (a chat started in a class: its page has the box, and what is asked there is a new chat filed under it)
        clean();
        setClassId(at);
        setView("class");
        return void focusBox();
      case "chat":
        if (!loadChats().some((c) => c.id === to.chatId)) return setView("library");
        setChatId(to.chatId!);
        chatIdRef.current = to.chatId!;
        setView("chat");
        return void focusBox();
      case "screen": {
        if (hereRef.current?.own && view === "friends" && classes.some((c) => c.id === at && c.name.toLowerCase() === hereRef.current!.className.toLowerCase())) return; // (they are on it)
        return void myScreen(at);
      }
      case "tools":
        setToolGroup(null);
        setToolCourse(null);
        return setView("tools");
      case "home":
        return clean(), setView("home"), void focusBox();
      default:
        return setView(({ friends: "friends", library: "library", week: "today", voice: "voice", did: "did", settings: "settings" } as const)[to.place as "friends"] ?? "home");
    }
  };
  /** Their latest screen of this class, or a new one when there is none. No class: the screens page. */
  const myScreen = async (at: string | null, any = false): Promise<void> => {
    const [r, name] = await Promise.all([M.friends<{ screens: Screen[] }>({ do: "screens" }).catch(() => null), classes.find((c) => c.id === at)?.name ?? (at ? M.kit.classes().then((s: { classes?: Klass[] }) => s?.classes?.find((c) => c.id === at)?.name) : undefined)]);
    const cls = name ?? (any ? "My screen" : null);
    if (!cls) return void ((wentTo.current && (wentTo.current.screen = false)), setView("friends"));
    const mine = (r?.ok ? r.screens : []).filter((x) => x.className.toLowerCase() === cls.toLowerCase()).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
    toScreen(mine ? { id: mine.id, own: true } : { className: cls });
  };
  /** Something from a chat, a page or Milo himself, onto their own screen of that class. */
  const putOnScreen = useRef<(classId: string | null, j: Job) => void>(() => {});
  putOnScreen.current = (at, j) => {
    setScreenJob(j);
    const on = view === "friends" ? hereRef.current : null; // (on their own screen already: that is the one)
    if (!on?.own) void myScreen(at, true);
  };
  const hereRef = useRef<{ id: string; className: string; own: boolean } | null>(null); // the screen that is open and ready
  const [here, setHere] = useState(hereRef.current);
  const onHere = useCallback((x: typeof hereRef.current) => ((hereRef.current = x), setHere(x)), []);
  const [screenJob, setScreenJob] = useState<Job | null>(null);
  const jobDone = useCallback((d: JobDone) => (setScreenJob((j) => (j?.id === d.id ? null : j)), window.milo.home.action({ kind: "screen_done", ...d })), []);
  /** A trip Milo sent them on: he says it is done when the place is really there, not when it was asked for. */
  const wentTo = useRef<{ id: number; screen: boolean } | null>(null);
  const [, setTrips] = useState(0);
  /** Sent here by Milo: go, then say it was done. The line that asked for it isn't a chat, so it leaves none behind. */
  const tripRef = useRef<(p: unknown) => void>(() => {});
  tripRef.current = (p) => {
    const t = p as { id?: number; base?: boolean; to?: AevosTo; words?: string[]; asks?: string[]; more?: boolean; line?: string } | null;
    if (!t?.id || !t.to || !!t.base !== base) return; // (still finding out which Home it is: "ready" is said again then)
    goLine.current = { text: String(t.line ?? ""), at: Date.now() };
    if (lastTrip.current !== t.id) {
      lastTrip.current = t.id;
      // only a chat that is nothing but this order, word for word, and his question about it
      const flat = (s: string) => stripFiller(s.replace(/\s*\(for [^()]+\)$/, "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const words = new Set((t.words ?? []).map(flat)), asks = new Set(t.asks ?? []);
      const only = t.more ? undefined /* (what else they asked for is answered in it) */ : chatsRef.current.find((c) => !!c.messages.length && !c.files?.length && Date.now() - c.messages[0].at < 180e3 && c.messages.every((m) => (m.role === "user" ? words.has(flat(m.text)) : m.role === "milo" && asks.has(m.text))));
      if (only) {
        editChats((all) => all.filter((c) => c.id !== only.id));
        if (chatIdRef.current === only.id) (setChatId(null), (chatIdRef.current = null));
      }
      goTo(t.to);
    }
    wentTo.current = { id: t.id, screen: t.to.place === "screen" && base };
    setTrips((n) => n + 1);
  };
  useEffect(() => {
    const s = stay.current;
    if (s && s.id === chat?.id && s.n === chat.messages.length) return; // (what came in just now; their own next line goes to the end again)
    stay.current = null;
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat?.messages.length, steps.length]);

  // opening a chat lands on its newest message, not its first
  useEffect(() => {
    if (base && view === "chat") endRef.current?.scrollIntoView({ block: "end" });
  }, [base, view, chatId]);

  // ---------------- derived ----------------
  /** one honest word for the school, the same everywhere (a sign-in that ran out is not "connected") */
  const school =
    dueErr === "setup" || (!portal && !d2l?.ok)
      ? "School not connected"
      : !online
        ? "Offline"
        : dueErr === "signin" || d2l?.ok === false
          ? "School signed out"
          : d2l?.ok
            ? "School connected"
            : "Checking school";
  const week = useMemo(
    () =>
      (due ?? [])
        .filter((d) => d.due_iso && new Date(d.due_iso).getTime() > now - 6 * 3600e3 && new Date(d.due_iso).getTime() < now + 10 * DAY)
        .sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? "")),
    [due, now]
  );
  const next = useMemo(() => firstOffer(week.map((d) => ({ ...d, urgent: d.due_iso ? new Date(d.due_iso).getTime() - now < 48 * 3600e3 : false })), now), [week, now]);
  const exam = examSoon(week, now);
  const classOf = (name: string) => classOfName(name, classes);
  // D2L just came back (signed in again, Chrome reopened): fill the grades in right away, don't wait 10 minutes
  const d2lWas = useRef<boolean | null>(null);
  useEffect(() => {
    const ok = d2l?.ok ?? null;
    if (ok && d2lWas.current === false && portal) {
      void M.home.grades(portal, true).then(setGrades);
      void loadDue();
      if (!classes.length) void lineUp(portal);
    }
    d2lWas.current = ok;
  }, [d2l?.ok, portal]);
  // Milo tells Home the moment D2L signs out or back in (no button, no waiting 10 minutes)
  useEffect(() => M.home.onD2lState?.((s) => setD2l((d) => ({ ok: s.ok, via: d?.via }))), []);
  const gradeOf = (name: string) => gradeOfName(name, grades);
  // ---- checkup: run on open and every 30 minutes; fixes rerun it ----
  const [check, setCheck] = useState<MiloCheckItem[] | null>(null);
  const [checking, setChecking] = useState(false);
  const runCheckup = useCallback(async () => {
    if (DEMO) return setCheck([]);
    setChecking(true);
    const r = await M.checkup(portal).catch(() => null);
    setChecking(false);
    if (r) setCheck(r);
  }, [portal]);
  useEffect(() => {
    void runCheckup();
    const t = window.setInterval(() => void runCheckup(), 30 * 60e3);
    return () => window.clearInterval(t);
  }, [runCheckup]);
  const fixCheck = async (i: MiloCheckItem) => {
    const k = i.fix?.kind;
    if (k === "sign-in") setView("settings");
    else if (k === "d2l") {
      connectSchool();
    } else if (k === "unpause") {
      await M.pause.set(false).then(setPaused);
    } else if (k === "google" || k === "chrome") {
      const r = await M.checkupFix(k).catch(() => null);
      if (r?.text) setVoiceLines((v) => [...v.slice(-4), { who: "milo", text: r.text }]);
    } else if (k === "screen" || k === "hands" || k === "mic") await M.permAsk(k);
    window.setTimeout(() => void runCheckup(), k === "retry" ? 0 : 4000);
  };

  // tell Milo's brain what Home base knows, so chat can use it (never sent anywhere else)
  useEffect(() => {
    if (DEMO) return;
    M.setContext?.({ portal, classes: classes.map((c) => ({ name: c.name, grade: gradeOf(c.name) })) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal, classes, grades]);
  const known = classes.map((c) => gradeOf(c.name)).filter((g): g is number => g != null);
  const avg = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  const weekEnd = base ? new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate() + 7).getTime() : now + 7 * DAY; // (the same seven days My week shows)
  const thisWeek = week.filter((d) => new Date(d.due_iso!).getTime() < weekEnd);
  const dayStart = new Date(new Date(now).toDateString()).getTime();
  const nowPos = ((now - dayStart) / (7 * DAY)) * 100;
  const marks = thisWeek.map((d) => ({ d, left: ((new Date(d.due_iso!).getTime() - dayStart) / (7 * DAY)) * 100 })).filter((m) => m.left <= 100);
  const days = Array.from({ length: 7 }, (_, i) => new Date(dayStart + i * DAY).toLocaleDateString("en-US", { weekday: "short", day: "numeric" }).toUpperCase());
  const greeting = (() => {
    const h = new Date(now).getHours();
    const n = (localStorage.getItem("milo.name") || "").split(" ")[0];
    return `${h < 5 ? "Hey" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}${n ? `, ${n}` : ""}.`;
  })();
  const sub = dueLine({ err: dueErr, loaded: !!due, pending: duePending, n: thisWeek.length, first: !next?.due_iso ? "" : whenShort(next.due_iso) === "TODAY" ? "today" : whenShort(next.due_iso) === "TMRW" ? "tomorrow" : new Date(next.due_iso).toLocaleDateString("en-US", { weekday: "long" }) });
  const trouble = dueTrouble(dueErr);
  const chips = [
    "What's next?",
    next ? `Start ${next.title}` : "What's due this week?",
    "Quiz me on my last lecture",
    classes[0] ? `What do I need on the ${classes[0].name} final?` : "What can you do?",
    "Write a paper on…",
  ];
  const cls = classes.find((c) => c.id === classId) ?? null;
  const running = [
    ...(paper ? [{ what: paper.what || "Writing a paper", detail: paper.text, pct: paper.of ? ((paper.step ?? 0) / paper.of) * 100 : 20, live: true }] : []),
    ...(job && ["planning", "running", "checking"].includes(job.status)
      ? [{ what: job.goal.replace(/^In Chrome, /, "").slice(0, 70), detail: `${job.steps.filter((s) => s.status === "done").length}/${job.steps.length} steps`, pct: job.steps.length ? (job.steps.filter((s) => s.status === "done").length / job.steps.length) * 100 : 10, live: true }]
      : []),
    ...(lecture ? [{ what: `Listening${lecture.course ? ` · ${lecture.course}` : ""}`, detail: `${Math.max(1, Math.round((now - lecture.startedAt) / 60e3))} min · notes after class`, pct: 100, live: true }] : []),
  ];
  const lastDone = acts.find((a) => now - a.at < 6 * 3600e3);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const growth = useMemo(() => readGrowth(new Date(now)), [now, view]);
  const moments = useMemo(() => readMoments(), [view, now]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const seen = levelSeen(growth.level);
    if (growth.level > seen) {
      setLevelFrom(seen);
      setLevelUp(growth.level);
    }
  }, [growth.level]);
  const examCls = exam ? classOf(exam.course) : null;
  const today = useToday(M, portal, due, view === "today");
  useEffect(() => {
    if (!exam) return;
    void M.kit.notes().then((n) => setExamNotes(n.filter((x) => x.course === exam.course || (!!examCls && classOf(x.course)?.id === examCls.id))));
    if (examCls) void M.lib.list({ classId: examCls.id, app: "study" }).then((l) => setExamSets(l.length));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam?.title, examCls?.id]);
  const laterDue = (due ?? []).filter((d) => d.due_iso && new Date(d.due_iso).getTime() >= now + 7 * DAY).sort((a, b) => (a.due_iso ?? "").localeCompare(b.due_iso ?? "")).slice(0, 3);
  const heroMood: FrogMood = paused?.on
    ? "sleep"
    : !online
    ? "sleep"
    : dueErr
      ? "worried"
      : working
        ? "think"
        : exam
          ? "focus"
          : due && duePending === 0 && !thisWeek.length
            ? "happy"
            : "wave";
  const shareMoments: Moment[] = [
    ...(growth.streak
      ? [{ id: "streak", kicker: "STUDY STREAK", big: `${growth.streak} day${growth.streak === 1 ? "" : "s"} in a row.`, small: "Locked in every single day", mood: "celebrate" as FrogMood, from: "#5B2FB0", to: "#2A1452" }]
      : []),
    { id: "level", kicker: "LEVEL UP", big: `Milo hit level ${growth.level}.`, small: `${growth.name} · ${growth.xp} XP from real studying`, mood: "happy", from: "#2F8F6A", to: "#123826" },
    ...(growth.stepsDone
      ? [{ id: "steps", kicker: "GETTING IT DONE", big: `${growth.stepsDone} step${growth.stepsDone === 1 ? "" : "s"} finished.`, small: "One small step at a time", mood: "write" as FrogMood, from: "#C4652F", to: "#4A2112" }]
      : []),
  ];
  const pickOutfit = (id: FrogOutfit) => {
    if (!unlocked(growth.level, id)) return;
    setOutfit(id);
    setOutfitState(id);
  };
  const dismissWelcome = () => {
    try {
      localStorage.setItem("milo.home.welcomed", String(Date.now()));
    } catch {
      /* full */
    }
    setWelcomed(true);
  };

  // ---------------- keys ----------------
  const overlayNow = useRef(overlay);
  overlayNow.current = overlay;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (overlayNow.current === "voice" && document.querySelector(".hb--base")) M.home.action({ kind: "mic_off" }); // (the talk box goes, so his mic does too)
        setOverlay((o) => (o === "cmdk" ? null : "cmdk"));
      } else if (e.metaKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        newChat();
      } else if (e.key === "Escape") (overlayNow.current === "voice" && document.querySelector(".hb--base") && M.home.action({ kind: "mic_off" }), setOverlay(null));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------- the new Home base: its own state ----------------
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [openedFrom, setOpenedFrom] = useState<{ view: View; name: string } | null>(null); // back goes to where it was opened
  const newMade = useRef<Made | null>(null);
  const [madeN, setMadeN] = useState(0); // something was made or changed: the lists are read again
  const onView = useRef<View>(view);
  onView.current = view;
  const [seenWork, setSeenWork] = useState(() => localStorage.getItem("milo.seenWork") || "");
  const [libNotes, setLibNotes] = useState<Note[]>([]);
  const [libItems, setLibItems] = useState<LibItem[]>([]);
  const [deploy, setDeploy] = useState(false);
  const [deployPick, setDeployPick] = useState<{ title: string; course: string; due: string; kind?: string } | null>(null);
  const [toolGroup, setToolGroup] = useState<ToolGroup | null>(null);
  const [litTool, setLitTool] = useState<ToolGroup | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const askRef = useRef<HTMLElement | null>(null);
  const hopRef = useRef<(() => void) | null>(null);
  const [winH, setWinH] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    if (!base) return;
    const load = () => void M.work.list().then((l) => setWorkItems(l ?? [])).catch(() => {});
    load();
    const size = () => setWinH({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", size);
    const off = M.work.onChange(load);
    return () => {
      off();
      window.removeEventListener("resize", size);
    };
  }, [base]);
  useEffect(() => {
    if (!base) return;
    const read = () => {
      void M.kit.notes().then((l) => setLibNotes(l ?? [])).catch(() => {});
      void M.lib.list({ classId: "all" }).then((l) => setLibItems(l ?? [])).catch(() => {});
    };
    read();
    window.addEventListener("focus", read); // (made or changed in one of his small apps meanwhile)
    return () => window.removeEventListener("focus", read);
  }, [base, view, madeN]);
  const [allScreens, setAllScreens] = useState<(Screen & { friend?: string })[]>([]);
  // (papers are kept past what the list of what he did remembers)
  const papers = useMemo(() => {
    if (DEMO) return acts;
    const l = keepPapers(keptPapers(), acts);
    try {
      localStorage.setItem("milo.home.papers", JSON.stringify(l));
    } catch {
      /* full: this time only what the list has */
    }
    return l;
  }, [acts]);
  const shelf: Shelf = useMemo(() => ({ chats, work: workItems, notes: libNotes, items: libItems, screens: allScreens, acts: papers, classes }), [chats, workItems, libNotes, libItems, allScreens, papers, classes]);
  useEffect(() => {
    setSideOpen(false);
    setDeploy(false);
    if (view !== "library") (setOpened(null), setOpenedFrom(null), setLibClass(null));
  }, [view, chatId, classId]);
  // he has said his answer since the last step: he is back, whatever the last step was
  const answered = (chat?.messages[chat.messages.length - 1]?.at ?? 0) >= (steps[steps.length - 1]?.at ?? 0) && chat?.messages[chat.messages.length - 1]?.role === "milo";
  /** he is on the student's screen, doing something (a lecture he hears from here) */
  const isOut = !!(paper || sweep || (job && ["planning", "running", "checking"].includes(job.status)) || filesOn.current.size > 0 || (steps.some((s) => s.state === "doing" && now - s.at < 45e3) && !answered)); // (a file can be quiet for longer than 45 seconds)
  const month = useMonth(`${isOut} ${monthSay}`, M); // (again when he goes out, when he is back, and when it said something)
  outNow.current = isOut;
  busyNow.current = isOut || steps.length > 0 || filesOn.current.size > 0;
  // One Milo (src/renderer/oneMilo.ts): the screen says when it needs him, home says when he is drawn here
  const [screenOut, setScreenOut] = useState(false);
  const [gone, setGone] = useState(false);
  const [win, setWin] = useState(() => ({ seen: document.visibilityState !== "hidden", front: document.hasFocus() }));
  useEffect(() => {
    const look = () => setWin({ seen: document.visibilityState !== "hidden", front: document.hasFocus() });
    document.addEventListener("visibilitychange", look); // (on a Mac this is also "fully covered by another window")
    window.addEventListener("focus", look);
    window.addEventListener("blur", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("blur", look);
    };
  }, []);
  const reads = (view === "chat" && !!chat) || overlay === "voice";
  /** the class they are in, wherever that is: its page, a chat of it, or its screen */
  const atClass = view === "class" ? classId : view === "chat" && chat ? classOfChat(chat, classes) : view === "friends" && here ? classNamed(here.className, classes) : null;
  const classRows = useMemo(() => (base && atClass ? rowsOf(shelf).filter((x) => x.classId === atClass) : []), [base, shelf, atClass]);
  const [asked, setAsked] = useState(0);
  const [recording, setRecording] = useState(false); // Write Like Me has the mic
  useEffect(() => {
    if (base) M.home.action({ kind: "where", here: win.seen && !gone, front: win.seen && win.front, reads, out: screenOut, rec: recording, open: win.seen, at: { place: view, classId: atClass, className: classes.find((c) => c.id === atClass)?.name ?? "", screen: view === "friends" && here?.own ? { id: here.id, className: here.className } : null, ...(view === "chat" && chatId ? { chat: chatId } : {}) } });
  }, [base, win, gone, reads, screenOut, recording, asked, view, atClass, classes, here, chatId]);
  // he is told they are there after he is told where "there" is (the line above), and a screen only once it is up
  useEffect(() => {
    const t = wentTo.current;
    if (!t || (t.screen && !here)) return;
    wentTo.current = null;
    window.milo.home.action({ kind: "went", id: t.id });
  });
  // the open screens: my own, and the rooms I share. Where to pick up again, on Home and on the class page
  const [openScreen, setOpenScreen] = useState<{ id: string; own?: boolean } | { className: string; topic?: string } | null>(null);
  const [screens, setScreens] = useState<(Screen & { friend?: string })[]>([]);
  const [review, setReview] = useState<{ name: string; n: number } | null>(null);
  useEffect(() => {
    if (!base || !(["home", "class", "chat", "library"].includes(view) || overlay === "cmdk")) return;
    let over = false;
    void Promise.all([M.friends<{ screens: Screen[] }>({ do: "screens" }).catch(() => null), M.friends<{ rooms: { id: string; className: string; topic: string; friend: string; waiting: boolean; at: string }[] }>({ do: "list" }).catch(() => null)]).then(([own, shared]) => {
      if (over) return;
      const l = [...(own?.ok ? own.screens.filter((x) => x.things > 0 || x.topic) : []), ...(shared?.ok ? shared.rooms.filter((x) => x.friend && !x.waiting).map((x) => ({ id: x.id, className: x.className, topic: x.topic, at: x.at, things: 1, friend: x.friend })) : [])].sort((a, b) => (a.at < b.at ? 1 : -1));
      setScreens(l.slice(0, 6));
      setAllScreens(l);
      const k = l.map((x) => classes.find((c) => c.name.toLowerCase() === x.className.toLowerCase())).find(Boolean);
      if (!k) return setReview(null);
      void M.classAbout(k.id).then((m) => !over && setReview(m?.review ? { name: k.name, n: m.review } : null), () => {});
    });
    return () => void (over = true);
  }, [base, view, classId, classes, overlay]);
  const toScreen = (to: { id: string; own?: boolean } | { className: string; topic?: string }) => (setOpenScreen(to), setView("friends"));
  const [topSlot, setTopSlot] = useState<HTMLElement | null>(null); // the right end of the top line, for the page that is open
  const [libClass, setLibClass] = useState<string | null>(null); // the class the Library opens on
  const [room, setRoom] = useState<ToolGroup | null>(null); // the room that is open under the message box
  const [toolCourse, setToolCourse] = useState<string | null>(null);
  useEffect(() => {
    setRoom(null);
    setLitTool(null);
    if (view === "home") setToolCourse(null);
  }, [view, classId]);
  const [justBack, setJustBack] = useState(false);
  const wasOut = useRef(false);
  useEffect(() => {
    const was = wasOut.current;
    wasOut.current = isOut;
    if (isOut) return setDeploy(false), setJustBack(false);
    if (!was) return;
    setJustBack(true); // he walks back in with it in his hands
    const t = window.setTimeout(() => setJustBack(false), 5500);
    return () => window.clearTimeout(t);
  }, [isOut]);
  const words = useMemo(() => seaWords({ classes, due: due ?? [], notes: libNotes, chats }), [classes, due, libNotes, chats]);

  // ---- the first five minutes (home/base/First.tsx): in place of Home until a new student is through ----
  const first = useFirst(base && !DEMO, chats);
  const [aside, setAside] = useState(false); // the school's sign-in page is up on the right
  const [firstFile, setFirstFile] = useState<File | null>(null); // a syllabus dropped on the page
  const viewWas = useRef(view);
  useEffect(() => {
    const was = viewWas.current;
    viewWas.current = view;
    if (was === view || !(first.solo || going(first.f))) return;
    // they went somewhere by themselves: that is fine, and Home keeps the short list of what is left
    if (first.stage ? was === "home" : view !== "chat" && view !== "class") first.end();
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps
  // closed inside their first class: it is opened again, with its three choices (or, when he helped already, what comes after)
  const reopened = useRef(false);
  useEffect(() => {
    if (reopened.current || !base || DEMO) return;
    reopened.current = true;
    const f = first.f;
    if (!f || f.step !== "inside") return;
    if (f.helped) return first.go("desk");
    void M.kit.classes().then((s: { classes?: Klass[] }) => {
      const l = s?.classes ?? [], at = l.find((c) => c.id === f.classId) ?? l[0];
      if (!at) return first.go("classes");
      setClasses(l);
      viewWas.current = "class";
      setClassId(at.id);
      setView("class");
    }, () => first.go("classes"));
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
  /** One of the three things for their first class. Each one is what Aevos does for anyone who asks for it. */
  const tryOne = (c: Choice, k: Klass) => {
    if (c.id === "photo") return setDraft(PHOTO_ASK), files.pick();
    if (c.id === "guide" || c.id === "notes") return send(c.say!, true);
    if (c.id === "week") return first.end({ helped: true }), send("What's next?");
    if (c.id === "board") return first.end({ helped: true }), void myScreen(k.id);
    first.end({ helped: true });
    send(c.say!, true);
  };
  const addClass = (how: "add" | "school") => (setSideOpen(false), newChat(), (viewWas.current = "home"), first.add(how));
  /** Another name for a class they typed. Its notes go by the name, so they get the new one too. */
  const nameClass = async (k: Klass, name: string): Promise<boolean> => {
    const s = await M.kit.classes().catch(() => null);
    if (s?.classes.some((c) => c.id !== k.id && c.name.toLowerCase() === name.toLowerCase())) return setNotice("You have a class with that name already."), false;
    const saved = s && (await M.kit.saveClasses(s.classes.map((c) => (c.id === k.id ? { ...c, name } : c)), s.active).catch(() => null));
    if (!saved) return setNotice("I couldn't save that. Try again."), false;
    for (const n of (await M.kit.notes().catch(() => [])) ?? []) if (n.course.toLowerCase() === k.name.toLowerCase()) await M.kit.saveNote({ ...n, course: name }).catch(() => null);
    setClasses(saved.classes);
    setMadeN((n) => n + 1);
    return true;
  };
  /** Off the list. What was made in it stays: main takes the class off those things (kit:classes-save), here its chats. */
  const dropClass = async (k: Klass) => {
    const s = await M.kit.classes().catch(() => null);
    const saved = s && (await M.kit.saveClasses(s.classes.filter((c) => c.id !== k.id), s.active === k.id ? null : s.active).catch(() => null));
    if (!saved) return setNotice("I couldn't remove it. Try again.");
    editChats((all) => all.map((c) => (classOfChat(c, classes) === k.id ? { ...c, classId: null, set: true } : c)));
    setClasses(saved.classes);
    setMadeN((n) => n + 1);
    newChat();
  };
  // ---- work they sent from their iPhone: said here in its own chat, as if they had typed it (base/usePhone.ts) ----
  const sendRef = useRef(send);
  sendRef.current = send;
  const atNow = useRef<Parameters<typeof usePhone>[0]["now"]>(() => ({ busy: false, steps: [], sweep: null, job: null }));
  atNow.current = () => ({ busy: busyNow.current || atIt || lookingUp, steps, sweep, job: job && Date.now() - job.updatedAt < 30 * 60e3 ? { status: job.status, question: job.question, at: job.updatedAt } : null });
  const phone = usePhone({
    M, on: base && baseSaid && !DEMO,
    chat: (id) => chatsRef.current.find((c) => c.id === id),
    fetch: async () => void (await driver.current?.now()),
    make: (b) => {
      const fresh: Chat = { id: b.chatId, title: b.text.slice(0, 60), classId: b.classId ?? classIn(b.text, classes), at: Date.now(), messages: [] };
      chatsRef.current = [fresh, ...chatsRef.current];
      saveChats(chatsRef.current);
      setChats((all) => (all.some((c) => c.id === fresh.id) ? all : [fresh, ...all]));
    },
    say: (id, text, name) => {
      setOverlay(null);
      setChatId(id);
      chatIdRef.current = id;
      setView("chat");
      window.setTimeout(() => sendRef.current(text, undefined, name), 200); // (once that chat is the one that is open, for the screen too)
    },
    stop: () => stopAll(),
    listen: (id) => ((heardFor.current = id), (wroteFor.current = [])),
    wrote: () => wroteFor.current,
    now: () => atNow.current(),
  });
  const toAccount = () => (setView("settings"), window.setTimeout(() => (document.getElementById("hb-email")?.scrollIntoView({ block: "center" }), document.getElementById("hb-email")?.focus()), 250));
  const guest = !!acct && (!acct.signedIn || !!acct.guest);

  const [picking, setPicking] = useState<string | null>(null);
  const startNext = (kind: "together" | "do" | "teach") => next && startItem(kind, { title: next.title, course: next.course, due: next.due, kind: next.kind });
  /** Start any assignment: show it in the chat, and Milo takes it from there. */
  const startItem = (how: "together" | "do" | "teach", next: { title: string; course: string; due: string; kind?: string }) => {
    const words = (k: typeof how) => (k === "together" ? `Help me do ${next.title}` : k === "teach" ? `Teach me what I need for ${next.title}` : `Do ${next.title} for me`);
    const kind = how; // ("do" on a quiz or a test: he asks first if it is practice or allowed, App.tsx doItForMe)
    startIn.current = classOf(next.course)?.id ?? null;
    setPicking(null);
    setView("chat");
    setChatId(null);
    chatIdRef.current = null;
    appendToChat({ role: "user", text: words(kind), at: Date.now() });
    if (paused?.on) return appendToChat({ role: "milo", text: "I'm paused right now, so I didn't start it. Turn me back on in Settings and press Start again.", at: Date.now() + 1 });
    asking(chatIdRef.current);
    setSteps([]);
    M.home.action({ kind, item: { title: next.title, course: next.course, due: next.due, kind: next.kind } }); // (its kind too: "Chapter 5" can be a quiz, and only D2L says so)
  };
  /** "Watch": the chat it was asked in. With none (asked out loud), the steps on a page of their own. */
  const watch = () => {
    const id = askedIn.current;
    if (id && chatsRef.current.some((c) => c.id === id)) (setChatId(id), (chatIdRef.current = id));
    setView("chat");
  };
  const stopAll = () => {
    if (base) {
      // what "stop" does, said straight to him: everything he is making, reading, drawing or looking up ends, and he says so once
      finishSteps("Stopped");
      filesOn.current.clear();
      void M.jobStop();
      return M.home.action({ kind: "stop" });
    }
    M.stopResearch();
    M.stopTask();
    void M.jobStop();
    void M.paperStop();
  };
  const openVoice = () => {
    setVoiceLines([]);
    setOpening(true);
    setOverlay("voice");
    if (base && !["home", "chat", "class"].includes(view)) setView("home"); // (there is no message box on the other pages)
    if (!paused?.on) M.home.talk();
  };
  const [opening, setOpening] = useState(false); // his mic was asked for and hasn't come on yet
  useEffect(() => {
    if (!opening) return;
    if (mic) return setOpening(false);
    const t = window.setTimeout(() => setOpening(false), 5000);
    return () => window.clearTimeout(t);
  }, [opening, mic]);
  const endVoice = () => {
    setOverlay(null);
    M.home.action({ kind: "mic_off" });
  };
  /** The new Home base (Jake, Dec 25 2026): Milo sits on the horizon, home is one message box, and everything he
   *  brings back is in the library. Same data, same doors as the look before it. */
  function newHome() {
    const empty = view === "chat" && !chat?.messages.length && !steps.length && !isOut;
    const place: Place = empty ? "home" : view;
    const hasBox = place === "home" || place === "chat" || place === "class";
    const inClass = place === "class" && !!cls; // (an empty class page: Milo on the line, the box in the middle, like Home)
    const k = place === "chat" || place === "class" ? classes.find((c) => c.id === atClass) ?? null : null; // the class they are in
    const last = chat?.messages[chat.messages.length - 1];
    const waiting = place === "chat" && last?.role === "user" && now - last.at < 60e3;
    const lastVoice = voiceLines[voiceLines.length - 1];
    const deploying = deploy && hasBox;
    const moment: MiloMoment =
      paused?.on || !online ? "sleep" : overlay === "voice" ? (lastVoice?.who === "milo" ? "resonance" : "listen") : isOut ? "weave" : deploying ? "offering" : waiting ? "think" : justBack ? "ink" : lecture ? "listen" : "rest";
    const unit = unitFor(winH.h, winH.w);
    const go = (v: View) => setView(v);
    const use = (t: Tool) => {
      const course = place === "class" || place === "chat" ? classes.find((c) => c.id === atClass)?.name ?? null : toolCourse; // (All tools opened from a class keeps the class)
      const words = toolWords(t, course);
      setRoom(null);
      setLitTool(null);
      if ("pick" in t) return void (hasBox || setView("home"), window.setTimeout(() => files.pick(), 60));
      if ("page" in t) return t.page === "friends" && course ? void myScreen(classes.find((c) => c.name === course)?.id ?? null) : setView(t.page);
      if (t.quiet && !DEMO && !paused?.on) {
        const at = classes.find((c) => c.name === course) ?? null;
        if (at) M.home.action({ kind: "snap_for", id: at.id, name: at.name }); // what he solves can be saved in this class
        return void M.home.route(words.text);
      }
      if (place !== "chat") (setChatId(null), (chatIdRef.current = null)); // a tool starts its own chat, unless it was picked in one
      if (words.send) return send(words.text, true);
      if (place !== "class" && place !== "chat") setView("home");
      setDraft(words.text);
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(words.text.length, words.text.length);
      }, 40);
    };
    const connect = connectSchool;
    const fresh = freshWork(workItems, now, seenWork);
    const lookOver = (w: WorkItem) => {
      const mark = `${w.id}:${w.updated}`;
      setSeenWork(mark);
      try {
        localStorage.setItem("milo.seenWork", mark);
      } catch {
        /* it just shows once more */
      }
      setLibClass(null);
      setOpened({ kind: "homework", id: w.id });
      setView("library");
    };
    const nextUp = inOrder(week, now).filter((d) => d.due_iso && Date.parse(d.due_iso) > now - 6 * 3600e3).slice(0, 3);
    /** A row of the one list, from the class page or the Library. */
    const openRow = (x: Row, from: { view: View; name: string } | null = null) => {
      if (x.kind === "chat") return setChatId(x.id), (chatIdRef.current = x.id), setView("chat");
      if (x.kind === "screen") return toScreen({ id: x.id, own: !x.friend });
      if (x.kind === "paper" && x.link) return M.openUrl(x.link);
      setOpened({ kind: x.kind === "homework" || x.kind === "note" ? x.kind : "item", id: x.id });
      setOpenedFrom(from);
      if (view !== "library") setLibClass(null);
      setView("library");
    };
    const hello = greeting.replace(/\.$/, "");
    const doing = sweep ? (sweep.of ? `Your homework, ${sweep.done} of ${sweep.of} answered` : "Reading your homework") : running[0] ? `${running[0].what}, ${running[0].detail}` : steps[steps.length - 1]?.text ?? "";
    const line: HomeLine = paused?.on
      ? { head: "Milo is paused", text: "He isn't looking at your screen, listening, or running anything.", action: { label: "Turn him back on", go: () => void M.pause.set(false).then(setPaused) } }
      : !online
        ? { head: "You're offline", text: "Your notes, flashcards and library still work. The rest waits for wifi." }
        : isOut
          ? { head: "He's on it", text: doing, action: { label: "Watch", go: watch } }
          : dueErr === "setup" || dueErr === "signin"
            ? { head: hello, text: sub, action: { label: dueErr === "setup" ? "Connect it" : "Sign back in", go: connect } }
            : dueErr === "offline"
              ? { head: hello, text: sub, action: { label: trying ? "Checking" : "Try again", go: () => void tryAgain() } }
            : fresh
              ? { head: hello, text: `${fresh.title}: ${workLine(fresh).replace(/^All/, "all")}`, action: { label: "Look it over", go: () => lookOver(fresh) } }
              : exam
                ? { head: hello, text: `${exam.title} is ${whenShort(exam.due_iso) === "TODAY" ? "today" : "tomorrow"}. Everything else can wait.`, action: { label: "Plan it with me", go: () => send(`Make me a study plan for ${exam.title} in ${exam.course} tonight`) } }
                : { head: hello, text: sub, ...(next && !nextUp.length ? { action: { label: `Start ${next.title}`, go: () => (setDeployPick({ title: next.title, course: next.course, due: next.due, kind: next.kind }), setDeploy(true)) } } : {}) };
    const dueIn = (id: string) => {
      const d = thisWeek.find((x) => classOf(x.course)?.id === id);
      if (!d?.due_iso) return "";
      const w = whenShort(d.due_iso);
      return w === "TODAY" ? "Today" : new Date(d.due_iso).toLocaleDateString("en-US", { weekday: "short" });
    };
    const progress = sweep ? (sweep.of ? sweep.done / sweep.of : 0) : running[0] ? Math.min(1, running[0].pct / 100) : 0;
    const allTools = (g: ToolGroup | null) => (setRoom(null), place !== "home" && setToolCourse(classes.find((c) => c.id === atClass)?.name ?? null), setToolGroup(g), setView("tools"));
    const box = (
      <AskBox
        boxRef={askRef}
        inputRef={inputRef}
        draft={draft}
        setDraft={setDraft}
        placeholder={place === "class" && cls ? `Ask about ${shortName(cls.name, 40)}` : "Ask anything, or tell Milo what to do"}
        onSend={(t) => send(place === "class" && cls ? forClass(t, cls.name) : t)}
        files={files}
        using={place === "chat" ? chat?.files ?? [] : []}
        onUnuse={(fid: string) => (editChats((all) => all.map((c) => (c.id === chatId ? { ...c, files: c.files?.filter((f) => f.id !== fid) } : c))), void M.friends({ do: "file_drop", ids: [fid] }))}
        onOpenFile={(fid: string) => M.friends<{ text?: string }>({ do: "file_look", id: fid }).then((r) => (r.ok ? "" : r.text))}
        onScreen={() => send("Look at my screen and help me with this")}
        onVoice={openVoice}
        M={M}
        paused={!!paused?.on}
        onRecording={setRecording}
        talking={overlay === "voice" ? { ...talkWords({ paused: !!paused?.on, mic, opening, last: voiceLines.at(-1) }), him: voiceLines.at(-1)?.who === "milo" && !paused?.on, go: paused?.on ? "Turn him back on" : "Talk again", again: () => (setOpening(true), paused?.on ? void M.pause.set(false).then((p) => (setPaused(p), M.home.talk())) : M.home.talk()), end: endVoice } : null}
        deploy={deploying}
        setDeploy={(on) => (setDeployPick(null), setDeploy(on))}
        items={(place === "class" && cls ? week.filter((d) => classOf(d.course)?.id === cls.id) : week).slice(0, 3).map((d) => ({ title: d.title, course: d.course, due: d.due, kind: d.kind }))}
        picked={deployPick}
        onStart={(k: Kind, i) => startItem(k, i)}
        out={isOut ? doing || "He's out working" : null}
        onStop={stopAll}
        doc={paper?.url ? () => M.openUrl(paper.url!) : null}
        done={progress || null}
        onWatch={place === "chat" ? () => endRef.current?.scrollIntoView({ block: "end" }) : isOut ? watch : null}
        tools={place === "home" ? null : { onUse: use, onLight: setLitTool, onAll: () => allTools(null) }}
      />
    );
    const forWhich = <ForClass classes={classes} at={toolCourse} onPick={setToolCourse} />;
    const rooms = <Rooms open={room} onOpen={setRoom} onUse={use} onLight={setLitTool} pick={place === "home" ? forWhich : null} onAll={allTools} />;
    // what he has for this class, said only when it is there
    const has = [["note", "notes"], ["cards", "cards"], ["homework", "homework"], ["chat", "chats"]].flatMap(([kind, w]) => (classRows.some((r) => r.kind === kind) ? [w] : []));
    const parts = [...has, ...((due ?? []).some((d) => classOf(d.course)?.id === cls?.id) ? ["due dates"] : [])];
    const classLine: HomeLine = paused?.on || !online || isOut ? line : { head: "What are we working on?", text: parts.length ? `I have your ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]} for this class.` : "Ask anything, add a file, or pick a tool." };
    const inside = inClass && first.inside && !paused?.on && !isOut;
    const firstLine: HomeLine = { head: SAY.inside(cls?.name ?? ""), text: files.list.length ? "Your syllabus is in the box. Press Deploy and I'll read it." : online ? SAY.insideSub : SAY.insideOff };
    const lastSaid = place === "chat" && last?.role === "milo" ? last.text : "";
    const bar = guest && outOfAI(lastSaid) ? <FirstBar text={SAY.limit} go={SAY.signin} onGo={toAccount} /> : first.inside && first.f?.helped && place === "chat" && !isOut && last?.role === "milo" ? <FirstBar text={SAY.helped(k?.name ?? "")} go={SAY.helpedGo} onGo={() => (newChat(), first.go("desk"))} onNo={() => first.end()} /> : null;
    const wrong = school === "School signed out", noSchool = wrong || school === "School not connected"; // (never connected is nothing to warn of: Home's own line offers it)
    // (said on the top line only then; the sidebar always says it)
    const title = ({ today: "My week", did: "What Milo did", tools: "All tools", voice: "Write Like Me", friends: "Study Rooms", library: "Library", settings: "Settings", milo: "Milo" } as Record<string, string>)[place] ?? "";
    const name = localStorage.getItem("milo.name") || "You";
    return (
      <div className="hb hb--base" data-place={place} data-open={inClass ? "" : undefined} data-room={place === "friends" && inRoom ? "" : undefined} data-deploy={deploying && (place === "home" || inClass) ? "" : undefined} data-first={first.stage ?? undefined} data-inside={inClass && first.inside && !first.f?.helped ? "" : undefined} data-aside={aside ? "" : undefined} style={{ "--u": `${unit}px`, "--drop": `${dropFor(winH.h)}px` } as React.CSSProperties}>
        <Side
          open={sideOpen}
          place={place}
          classId={classId}
          chatId={chatId}
          classes={classes}
          gradeOf={gradeOf}
          dueIn={dueIn}
          knock={knock}
          dueCount={duePending === 0 && due ? thisWeek.length : null}
          chats={chats}
          onFile={(id, k) => editChats((all) => all.map((c) => (c.id === id ? { ...c, classId: k, set: true } : c)))}
          onName={(id, title) => editChats((all) => all.map((c) => (c.id === id ? { ...c, title } : c)))}
          onDrop={(id) => (void M.friends({ do: "file_drop", ids: chats.find((c) => c.id === id)?.files?.map((f) => f.id) ?? [] }), editChats((all) => all.filter((c) => c.id !== id)), id === chatId && (view === "chat" ? newChat() : (setChatId(null), (chatIdRef.current = null))))}
          name={name}
          under={school}
          onNew={newChat}
          onFind={() => (overlay === "voice" && endVoice(), setOverlay("cmdk"))}
          onGo={(v) => (setSideOpen(false), v === "home" ? newChat() : (setOpened(null), setOpenedFrom(null), setLibClass(null), go(v)))}
          onAdd={DEMO || first.stage ? undefined : () => addClass("add")}
          onClass={(id) => (setSideOpen(false), setClassId(id), setView("class"))}
          onChat={(id) => (setSideOpen(false), setChatId(id), setView("chat"))}
        />
        <div className="bx-shade" onClick={() => setSideOpen(false)} />
        <main
          className="hb-main"
          data-drop={dropping && hasBox && (!first.stage || first.stage === "classes") ? "" : undefined}
          onDragOver={(e) => hasBox && e.dataTransfer.types.includes("Files") && (e.preventDefault(), setDropping(true))}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
          onDrop={(e) => {
            setDropping(false);
            if (!hasBox || !e.dataTransfer.files.length) return;
            e.preventDefault();
            if (first.stage) return first.stage === "classes" ? setFirstFile(e.dataTransfer.files[0]) : undefined;
            void files.add([...e.dataTransfer.files]);
          }}
        >
          <Scene
            box={askRef}
            hop={hopRef}
            onGone={setGone}
            state={{
              mode: place === "home" || inClass ? "home" : hasBox ? "perch" : "corner",
              inClass,
              moment,
              progress,
              away: isOut || screenOut,
              carry: justBack,
              words,
              lit: litTool ?? (place === "class" ? classId : null),
              reading: deploying || !!draft.trim(),
            }}
          />
          <header className="bx-top">
            <button className="bx-menu" aria-label="Open the menu" aria-expanded={sideOpen} onClick={() => setSideOpen((o) => !o)}>
              <BaseIcon k="menu" />
            </button>
            {k ? (
              <ClassTop key={k.id} M={M} cls={k} menu={place === "class" && !DEMO && typedClass(k, portal) ? <ClassMenu key={k.name} name={k.name} onName={(n) => nameClass(k, n)} onRemove={() => void dropClass(k)} /> : null} code={k.code} grade={gradeOf(k.name)} add={dueForm(k.id, "bc-line bc-add")} due={(due ?? []).filter((d) => classOf(d.course)?.id === k.id)} trouble={trouble} fix={noSchool ? { label: school === "School signed out" ? "Sign back in" : NO_SCHOOL, go: connect } : dueErr === "offline" ? { label: trying ? "Checking" : "Try again", go: () => void tryAgain() } : null} checking={!due && !dueErr ? 1 : dueChecking.filter((d) => classOf(d.course)?.id === k.id).length} now={now} rows={classRows} chatHits={(q) => new Set(findChats(chats, q).map((f) => f.chat.id))} rules={<RulesCard cls={k} />} choice={(d, done) => dueWays(d, done, <StartChoice item={{ title: d.title, course: d.course, due: d.due, kind: d.kind }} onPick={(how, i) => (done(), startItem(how, i))} />)} home={place === "class"} onClass={() => (setClassId(k.id), setView("class"))} onRow={(x) => openRow(x, place === "class" ? { view: "class", name: k.name } : { view: "chat", name: chat?.title ?? "Chat" })} onScreen={() => void myScreen(k.id)} onAsk={send} onAll={() => (setLibClass(k.id), setView("library"))} />
            ) : (
              <>
                <h1>{place === "chat" ? chat?.title ?? "New chat" : title}</h1>
                {place === "today" && <span className="bx-topsay">{weekSpan(now)}</span>}
                <span className="bx-flex" />
                {place === "today" && !paused?.on && !dueErr && thisWeek.length > 0 && <button className="bx-quiet" onClick={() => (setWeek(false), window.setTimeout(() => setWeek(true), 0))}>Find me time for it</button>}
                {place === "library" && !opened && <button className="bx-quiet" onClick={() => setView("did")}><BaseIcon k="did" size={16} /> What Milo did</button>}
                <div className="bx-slot" ref={setTopSlot} />
              </>
            )}
            <FromPhone M={M} said={phone} />
            {mic && (
              <button className="bx-mic" data-talk={mic === "talk" ? "" : undefined} onClick={() => M.home.action({ kind: "mic_off" })}>
                <i aria-hidden="true" /> {mic === "class" ? "Recording class" : mic === "talk" ? "Listening to you" : "Mic on, say “Milo”"} <b>Stop</b>
              </button>
            )}
            {wrong && !k && <button className="bx-state" onClick={connect} title={school === "School signed out" ? "Sign back in" : "Connect your school"}>{school}. <b>{school === "School signed out" ? "Sign in" : "Connect"}</b></button>}
          </header>
          {first.stage && place === "home" ? (
            <FirstStage
              key={first.stage}
              M={M}
              first={first}
              boxRef={askRef}
              online={online}
              classes={classes as never}
              onClasses={(l) => setClasses(l)}
              onSchool={(url) => {
                try {
                  localStorage.setItem("milo.portal", url); // (Milo on the screen hears this too)
                } catch {
                  /* this time only */
                }
                setDueErr(null);
                setD2l({ ok: true });
                setPortal(url);
              }}
              onGlad={() => hopRef.current?.()}
              onInside={(id, syllabus) => {
                if (syllabus) void files.add([syllabus]);
                setClassId(id);
                if (first.solo || first.f?.helped) first.end();
                else first.go("inside", { classId: id });
                viewWas.current = "class";
                setView("class");
              }}
              onBeen={() => (first.end({ closed: true }), toAccount())}
              out={screenOut}
              onAside={setAside}
              dropped={firstFile}
              onHome={() => (first.solo && first.end(), newChat())}
            />
          ) : place === "home" || inClass ? (
            <div className="bx-home" key={inClass ? `class ${cls!.id}` : "home"}>
              {DEMO && <p className="bx-demo">Demo: a sample student. Nothing real is read or changed.</p>}
              <Greeting
                line={inside ? firstLine : inClass ? classLine : line}
                onMilo={() => {
                  hopRef.current?.();
                  if (!isOut && !paused?.on) setDeploy(true);
                }}
              />
              {box}
              {inside && !deploying && <FirstTry name={cls!.name} online={online} files={!!portal && !!d2l?.ok} due={week.filter((d) => d.due_iso)} onPick={(c) => tryOne(c, cls!)} onLater={() => (newChat(), first.go("desk"))} />}
              {!inClass && !deploying && <MonthNote m={month} />}
              {inClass ? null : !deploying && rooms}
              {!inClass && !deploying && !room && <FirstList f={first.f} name={localStorage.getItem("milo.name") || ""} classes={classes.length} chats={chats} guest={guest} onClose={() => first.mark({ closed: true })} onDo={(id) => (id === "name" ? first.go("hello") : id === "class" ? first.go("classes") : id === "desk" ? first.go("desk") : id === "account" ? toAccount() : classes[0] ? (first.go("inside"), (viewWas.current = "class"), setClassId(classes[0].id), setView("class")) : first.go("classes"))} />}
              {!inClass && !deploying && !room && !paused?.on && <NextDue items={nextUp.map((d) => ({ title: d.title, course: d.course, due: d.due, kind: d.kind, when: whenDue(d.due_iso, now, d.due) }))} onStart={(d) => (setDeployPick({ title: d.title, course: d.course, due: d.due, kind: d.kind }), setDeploy(true))} />}
              {!inClass && !deploying && !room && screens.length > 0 && (
                <div className="bx-resume" role="group" aria-label="Pick up where you left off">
                  <span>Pick up</span>
                  {screens.slice(0, review ? 1 : 2).map((x) => (
                    <button key={x.id} onClick={() => toScreen({ id: x.id, own: !x.friend })}>
                      <b>{x.friend ? `You and ${x.friend}` : "Your room"}</b> {[x.className === "My screen" ? "" : x.className, x.topic].filter(Boolean).join(", ")}
                    </button>
                  ))}
                  {review && <button onClick={() => (setToolCourse(review.name), send(`Quiz me on what I'm shaky on in ${review.name}`))}><b>{review.n} to review</b> {review.name}</button>}
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="hb-scroll" key={place}>
                {pages}
                {place === "tools" && <ToolsPage pick={forWhich} first={toolGroup} onUse={use} onLight={setLitTool} onBack={newChat} />}
                {place === "voice" && <VoicePage M={M} onRecording={setRecording} paused={!!paused?.on} />}
                {place === "friends" && <FriendsPage slot={topSlot} M={M} classes={classes} name={name} job={screenJob} onJob={jobDone} onHere={onHere} open={openScreen} onOpened={() => setOpenScreen(null)} paused={!!paused?.on} onKnock={setKnock} wide={setInRoom} chats={chats} onRecording={setRecording} />}
                {place === "library" && (
                  <LibraryPage
                    key={libClass ?? "all"}
                    M={M}
                    onStart={newChat}
                    shelf={shelf}
                    opened={opened}
                    from={openedFrom?.name ?? ""}
                    onOpen={(o) => (setOpened(o), setOpenedFrom(null))}
                    onRow={(x) => openRow(x)}
                    onBack={() => (openedFrom ? setView(openedFrom.view) : setOpened(null))}
                    onRemove={(o) => void (o.kind === "homework" ? M.work.remove(o.id) : o.kind === "note" ? M.kit.deleteNote(o.id) : M.lib.remove(o.id)).then((ok) => (setMadeN((n) => n + 1), ok === false && setNotice("I couldn't delete that. Try again.")), () => setNotice("I couldn't delete that. Try again."))}
                    first={libClass}
                    onLink={(u) => M.openUrl(u)}
                    onChanged={() => setMadeN((n) => n + 1)}
                    waysFor={waysFor}
                    workWays={(w) => wordWays(w.title, w.lines.map((l) => `${l.label}\n${l.answer}`).join("\n\n"), w.classId ?? classNamed(w.course, classes))}
                  />
                )}
              </div>
              {place === "chat" && bar}
              {hasBox && <div className="bx-ask">{box}</div>}
            </>
          )}
        </main>
        {layers}
        {overlay === "cmdk" && (
          <Finder
            M={M}
            shelf={shelf}
            classes={classes.map((c) => ({ id: c.id, name: c.name, hint: pct(gradeOf(c.name)) }))}
            spots={[
              { label: "My week", icon: "week", go: () => go("today"), also: "due dates grades calendar" },
              { label: "Study Rooms", icon: "room", go: () => go("friends"), also: "screens board friends code" },
              { label: "Library", icon: "lib", go: () => (setLibClass(null), go("library")), also: "notes everything" },
              { label: "All tools", icon: "tools", go: () => allTools(null) },
              { label: "Settings", icon: "gear", go: () => go("settings") },
            ]}
            acts={[
              ...(next ? [{ label: `Start ${next.title}`, icon: "next", go: () => startNext("together") }] : []),
              { label: "Talk to Milo", icon: "voice", go: openVoice },
              { label: "New chat", icon: "plus", go: newChat },
              { label: "What Milo did", icon: "did", go: () => go("did") },
              { label: "Write Like Me", icon: "pen", go: () => go("voice") },
            ]}
            onRow={(x) => openRow(x)}
            onClass={(id) => (setClassId(id), setView("class"))}
            onTool={use}
            onAsk={send}
            onChatFile={(id) => {
              const c = chats.find((x) => x.files?.some((f) => f.id === id));
              if (c) (setChatId(c.id), (chatIdRef.current = c.id), setView("chat"));
            }}
            onClose={() => setOverlay(null)}
          />
        )}
      </div>
    );
  }

  // ---------- the same next steps on anything he made ----------
  const nameOfClass = (id: string | null) => classes.find((c) => c.id === (id && nowId(classAka, id)))?.name ?? "";
  const jobId = () => Date.now();
  const inClassWords = (say: (c: string) => string, id: string | null) => say(nameOfClass(id) ? ` for ${nameOfClass(id)}` : "");
  /** Words he wrote (an answer, homework he worked out): onto a screen, into the notes, into practice. */
  const wordWays = (title: string, text: string, id: string | null): Way[] => [
    { label: "Put in a study room", go: () => putOnScreen.current(id, { id: jobId(), k: "words", title, text }) },
    { label: "Save to notes", go: () => keepAsNote(M, { title, className: nameOfClass(id), text }).then((x) => (setMadeN((n) => n + 1), x ? `Saved to your ${nameOfClass(id) || "General"} notes.` : "I couldn't save it. Try again.")) },
  ];
  const waysFor = (m: Made): Way[] => {
    const item = libItems.find((x) => x.id === m.id), title = m.title.replace(/^Lesson: /, "");
    const ways: Way[] = [];
    if (m.app === "doc" || m.app === "slides" || m.app === "sheet") {
      const inLibrary = view === "library" && opened?.id === m.id;
      if (!inLibrary) ways.push({ label: "Open and edit", go: () => (setOpenedFrom(view === "chat" ? { view, name: "Chat" } : view === "class" ? { view, name: nameOfClass(classId) || "Class" } : null), setOpened({ kind: "item", id: m.id }), setView("library")) });
      if (m.app === "doc" && (item?.data as { look?: string } | undefined)?.look !== "code") ways.push({ label: "Make slides from it", go: () => send(`Make slides from “${m.title}”`) });
      if (m.app === "slides") ways.push({ label: "Quiz me on it", go: () => send(inClassWords((c) => `Make me flashcards${c} on ${title}`, m.classId)) });
      ways.push({ label: "Put in a study room", go: () => putOnScreen.current(m.classId, { id: jobId(), k: "put", made: m }) });
      return ways;
    }
    if (m.app === "study") ways.push({ label: item && isLesson(item) ? "Go on with it" : "Practice it", go: () => M.home.action({ kind: "open_item", id: m.id }) });
    ways.push({ label: "Put in a study room", go: () => putOnScreen.current(m.classId, { id: jobId(), k: "put", made: m }) });
    if (m.app === "note") ways.push({ label: "Quiz me", go: () => send(`Quiz me on my notes: ${title}`) }, { label: "Make cards", go: () => send(inClassWords((c) => `Make me flashcards${c} on ${title}`, m.classId)) });
    else if (m.app !== "study") ways.push({ label: "Practice problems", go: () => send(inClassWords((c) => `Make me five practice problems${c} on ${title}`, m.classId)) });
    if (m.app !== "note" && m.app !== "study")
      ways.push({
        label: "Save to notes",
        go: async () => {
          const it = (await M.lib.list({ classId: "all", app: m.app as "sketch" }).catch(() => [])).find((x: LibItem) => x.id === m.id), x = it && (await madeToNote(M, m.app as "sketch", it, nameOfClass(m.classId)));
          setMadeN((n) => n + 1);
          return x ? `Saved to your ${nameOfClass(m.classId) || "General"} notes.` : "I couldn't save it. Try again.";
        },
      });
    if (m.app !== "note" && m.app !== "study") ways.push({ label: "Change it", go: () => M.home.action({ kind: "open_item", id: m.id }) });
    ways.push({ label: "Study it with a friend", go: () => putOnScreen.current(m.classId, { id: jobId(), k: "put", made: m, friend: true }) });
    return ways;
  };
  // ---------------- what both looks share: the pages, and what lies over them ----------------
  const dueForm = (classId: string | null, className?: string) => (DEMO ? null : <AddDate M={M} classes={classes} classId={classId} className={className} onSaid={setDueSaid} />);
  const dueWays = (d: Due, done: () => void, ways: JSX.Element) => (DEMO ? ways : <DueMore M={M} d={d} classes={classes} onSaid={setDueSaid} onDone={done}>{ways}</DueMore>);
  const classPage = () => <ClassPage cls={cls!} grade={gradeOf(cls!.name)} due={(due ?? []).filter((d) => classOf(d.course)?.id === cls!.id)} checking={dueChecking.filter((d) => classOf(d.course)?.id === cls!.id).length} chats={chats.filter((c) => classOfChat(c, classes) === cls!.id).sort((a, b) => b.at - a.at)} onAsk={send} onChat={(id) => (setChatId(id), setView("chat"))} />;
  // (on exam night too: "Find me time for it" is on the top line then as well)
  const weekPanel = weekOpen && !paused?.on && !(base && dueErr === "setup") && ( // (no school yet: the card right there offers it)
    <WeekPanel
      M={M}
      due={due}
      pending={duePending}
      demo={DEMO}
      googleOn={!!google?.connected}
      dueErr={dueErr}
      outfit={outfit}
      onClose={() => setWeek(false)}
      onConnect={() => void joinGoogle()}
      connectNote={googleBusy ? GOOGLE_WAIT : googleMsg}
      onSay={(t) => setVoiceLines((v) => [...v.slice(-4), { who: "milo", text: t }])}
    />
  );
  const pages = (
    <>
      {DEMO && (
        <div className="hb-demobar" role="status">
          <b>DEMO</b> Sample student, fake classes. Nothing real is read or changed.
          <button className="hb-link" onClick={() => setDemo(false)}>
            Exit demo
          </button>
        </div>
      )}
      {/* ================= TODAY ================= */}
      {view === "today" && exam && !showAll && !paused?.on && (
        <div className="hb-page">
          {weekPanel}
          <ExamNight
            exam={exam}
            color={dotFor(examCls)}
            notes={examNotes}
            sets={examSets}
            hidden={duePending > 0 ? 0 : Math.max(0, thisWeek.length - 1)}
            outfit={outfit}
            weak={today.reply?.plan && today.reply.plan.classId === examCls?.id ? today.reply.plan.topics[0]?.name : undefined}
            onSend={send}
            onShowAll={() => setShowAll(true)}
          />
        </div>
      )}
      {view === "today" && !(exam && !showAll && !paused?.on) && (
        <div className="hb-page hb-rise">
          {exam && (
            <section className="hb-exam" aria-label="Exam coming up">
              <div>
                <div className="hb-kicker">EXAM NIGHT</div>
                <h2>
                  {exam.title} · {exam.course}
                </h2>
                <p>
                  {timeOf(exam.due_iso)} {whenShort(exam.due_iso) === "TMRW" ? "tomorrow" : "today"}. Everything else can wait.
                </p>
              </div>
              <div className="hb-row">
                <button className="hb-primary" onClick={() => send(`Make me a study plan for ${exam.title} in ${exam.course} tonight`)}>
                  Plan tonight
                </button>
                <button className="hb-ghost" onClick={() => send(`Quiz me for ${exam.title} in ${exam.course}`)}>
                  Quiz me
                </button>
              </div>
            </section>
          )}

          {!paused?.on && <Checkup items={check} busy={checking} onFix={(i) => void fixCheck(i)} onRun={() => void runCheckup()} />}
          {weekPanel}
          {paused?.on && (
            <section className="hb-state hb-state-paused" role="status">
              <MiloFrog size={64} mood="sleep" outfit={outfit} />
              <div>
                <b>Milo is paused{paused.until ? ` until ${new Date(paused.until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}</b>
                <span>He isn't looking at your screen, listening, or running anything. Your stuff below is just what D2L already said.</span>
              </div>
              <button className="hb-primary hb-sm" onClick={() => void M.pause.set(false).then(setPaused)}>
                Turn Milo back on
              </button>
            </section>
          )}
          {!online && (
            <section className="hb-state hb-state-off" role="status">
              <MiloFrog size={64} mood="sleep" outfit={outfit} />
              <div>
                <b>You're offline. I'm still here.</b>
                <span>Lock in, timers, your notes and flashcards still work. Chat, homework help and D2L wait for wifi, and anything I was doing picks up where it left off.</span>
              </div>
              <button className="hb-ghost hb-sm" onClick={() => send("Lock in for 50 minutes")}>
                Lock in offline
              </button>
            </section>
          )}
          {online && (dueErr === "signin" || dueErr === "setup" || (d2l?.ok === false && dueErr !== "offline")) && (
            <section className="hb-state hb-state-warn" role="status">
              <MiloFrog size={64} mood="worried" outfit={outfit} />
              <div>
                <b>{dueErr === "setup" ? "Connect D2L so I can watch your due dates" : "D2L signed me out"}</b>
                <span>{dueErr === "setup" ? "Once it's connected I'll catch every due date, even the ones the calendar misses." : "Your login expired, so due dates below might be out of date. Sign in to D2L in Chrome and I'll pick it right back up."}</span>
              </div>
              <button
                className="hb-primary hb-sm"
                onClick={connectSchool}
              >
                {dueErr === "setup" ? "Connect D2L" : "Sign back in"}
              </button>
            </section>
          )}
          {online && dueErr === "offline" && (
            <section className="hb-state hb-state-off" role="status">
              <MiloFrog size={64} mood="worried" outfit={outfit} />
              <div>
                <b>I couldn't reach D2L just now</b>
                <span>{due?.length ? "What's below is the last I saw, so it might be out of date." : "So I can't tell you what's due yet."} I try again by myself every 10 minutes.</span>
              </div>
              <button className="hb-primary hb-sm" disabled={trying} onClick={() => void tryAgain()}>
                {trying ? "Checking" : "Try again"}
              </button>
            </section>
          )}
          {online && !welcomed && due && !dueErr && (
            <section className="hb-wow" aria-label="Milo read your D2L">
              <MiloFrog size={120} mood="celebrate" outfit={outfit} />
              <div className="hb-wowtext">
                <div className="hb-kicker hb-purple">I JUST READ YOUR D2L</div>
                <h2>
                  {duePending > 0
                    ? "I'm still checking some of your due dates."
                    : thisWeek.length
                    ? `You've got ${thisWeek.length} thing${thisWeek.length > 1 ? "s" : ""} due this week.${next ? ` The first one is ${next.title}.` : ""}`
                    : "Nothing due this week. Nice."}
                </h2>
                <p>{next ? "Want me to start it with you? I'll split it into small steps, and nothing gets turned in without your yes." : "Want to get ahead while it's quiet?"}</p>
                <div className="hb-row">
                  {next && (
                    <button className="hb-primary" onClick={() => (dismissWelcome(), startNext("together"))}>
                      Start it together
                    </button>
                  )}
                  <button className="hb-ghost" onClick={dismissWelcome}>
                    {next ? "Show me around" : "Got it"}
                  </button>
                </div>
              </div>
            </section>
          )}

          {!base && <div className="hb-hello" data-week="">
            <div className="hb-hellome">
              <button className="hb-frogbtn" aria-label="Open Milo's room" onClick={() => setView("milo")}>
                <MiloFrog size={108} mood={heroMood} outfit={outfit} live={!base} />
              </button>
              <div>
                <h1>{greeting}</h1>
                <p>{sub}</p>
                <button className="hb-lvpill" onClick={() => setView("milo")}>
                  Level {growth.level} · {growth.streak ? `${growth.streak}-day streak` : "start a streak today"} · {growth.toNext ? `${growth.toNext} XP to level ${growth.level + 1}` : "max level"}
                </button>
              </div>
            </div>
            <div className="hb-stats">
              <div>
                <b>{due && duePending === 0 ? thisWeek.length : "—"}</b>
                <span>DUE THIS WEEK</span>
              </div>
              <div>
                <b>
                  {avg == null ? "—" : avg.toFixed(1)}
                  {avg != null && <small>%</small>}
                </b>
                <span>AVERAGE GRADE</span>
              </div>
              <div>
                <b>{acts.filter((a) => now - a.at < DAY && !a.undone).length}</b>
                <span>DONE FOR YOU TODAY</span>
              </div>
            </div>
          </div>}

          {!base && !paused?.on && <TodayCard today={today} classes={classes.map((c) => ({ ...c, color: dotFor(c) }))} onStart={(classId, size) => M.home.action({ kind: "study_today", classId, size })} onLesson={(id, over) => M.home.action({ kind: "study_lesson", id, over })} />}

          {!base && online && welcomed && !dueErr && due && duePending === 0 && !thisWeek.length && (
            <section className="hb-clear" aria-label="Nothing due this week">
              <MiloFrog size={96} mood="happy" outfit={outfit} />
              <div className="hb-cleartext">
                <h2>You're clear for the next 7 days.</h2>
                <p>{growth.streak ? `Want to get ahead while it's quiet? A 10-minute lock-in keeps your ${growth.streak}-day streak alive.` : "Want to get ahead while it's quiet?"}</p>
                <div className="hb-clearlist">
                  {laterDue.map((d) => (
                    <button key={d.title + d.due} onClick={() => send(`Start ${d.title} for ${d.course}`)}>
                      <span>Get ahead on {d.title}</span>
                      <em>{new Date(d.due_iso!).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</em>
                    </button>
                  ))}
                  <button onClick={() => send("Quiz me on my last lecture")}>
                    <span>Quiz me on my last lecture</span>
                    <em>6 questions</em>
                  </button>
                  <button onClick={() => send("Lock in for 25 minutes")}>
                    <span>Lock in for 25 minutes</span>
                    <em>{`+${XP.focusDay} XP`}</em>
                  </button>
                </div>
              </div>
            </section>
          )}

          {(!base || running.length > 0) && <section className="hb-card hb-live-card" aria-label="Milo, live">
            <div className="hb-cardhead">
              <span className="hb-kicker hb-purple">
                <i className={working ? "hb-live" : "hb-idle"} aria-hidden="true" />
                MILO · {paused?.on ? "PAUSED" : working ? "LIVE" : "READY"}
              </span>
              <span className="hb-muted">{running.length ? `${running.length} running` : base ? "Nothing running" : "Say or type anything"}</span>
            </div>
            {running.map((r, i) => (
              <div className="hb-job" key={i}>
                <span className="hb-spin" aria-hidden="true" />
                <span className="hb-jobtext">
                  <b>{r.what}</b>
                  <em> · {r.detail}</em>
                </span>
                <span className="hb-bar" aria-hidden="true">
                  <i style={{ width: `${Math.max(6, Math.min(100, r.pct))}%` }} />
                </span>
                <button className="hb-mini" onClick={() => setView("chat")}>
                  Watch
                </button>
              </div>
            ))}
            <div className="hb-job">
              <span className="hb-dotok" aria-hidden="true" />
              <span className="hb-jobtext">
                <b>{school === "School connected" ? "Keeping an eye on D2L" : school}</b>
                <em> · {school === "School connected" ? "warns you before anything's due" : "I can't see what's due until it's connected"}</em>
              </span>
              <span className="hb-bar" aria-hidden="true">
                <i style={{ width: "100%", background: "#2E2A3D" }} />
              </span>
              <span />
            </div>
            {lastDone && (
              <div className="hb-job">
                <span className="hb-check" aria-hidden="true">
                  <Ico d={I.check} size={14} w={2.4} />
                </span>
                <span className="hb-jobtext">
                  <b>{lastDone.title}</b>
                  <em> · {new Date(lastDone.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</em>
                </span>
                <span className="hb-bar" aria-hidden="true">
                  <i style={{ width: "100%", background: "#3DD68C" }} />
                </span>
                {lastDone.link ? (
                  <button className="hb-mini" onClick={() => M.openUrl(lastDone.link!)}>
                    Open
                  </button>
                ) : (
                  <span />
                )}
              </div>
            )}
          </section>}

          {base ? (
            <WeekDays
              due={due}
              trouble={trouble}
              pending={duePending}
              now={now}
              classes={(portal ? classes : []).map((c) => ({ id: c.id, name: c.name, grade: gradeOf(c.name) }))}
              choice={(d, over) => dueWays(d, over, <StartChoice item={{ title: d.title, course: d.course, due: d.due, kind: d.kind }} onPick={(k, i) => (over(), startItem(k, i))} />)}
              add={dueForm(null)}
              onClass={(id) => (setClassId(id), setView("class"))}
              first={next && next.due_iso ? next : null}
              ahead={[
                ...laterDue.map((d) => ({ label: `Get ahead on ${d.title}`, hint: new Date(d.due_iso!).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }), due: onlyTeach(d) ? d : undefined, go: () => send(`Start ${d.title}${d.course ? ` for ${d.course}` : ""}`) })),
                { label: "Quiz me on my last lecture", hint: "6 questions", go: () => send("Quiz me on my last lecture") },
                { label: "Lock in for 25 minutes", hint: "Quiet, no pings", go: () => send("Lock in for 25 minutes") },
              ]}
            >
              {!paused?.on && <TodayCard today={today} classes={classes.map((c) => ({ ...c, color: "#8f6bff" }))} onStart={(classId, size) => M.home.action({ kind: "study_today", classId, size })} onLesson={(id, over) => M.home.action({ kind: "study_lesson", id, over })} />}
            </WeekDays>
          ) : (
            <>
          <section className="hb-card" aria-label="The week">
            <div className="hb-cardhead">
              <span className="hb-kicker">THE WEEK</span>
              <span className="hb-muted">Deadlines move closer as the week goes</span>
            </div>
            <div className="hb-time">
              <div className="hb-track" />
              <div className="hb-past" style={{ width: `${nowPos}%` }} />
              {days.map((d, i) => (
                <div key={d} className="hb-day" style={{ left: `${(i * 100) / 7}%`, color: i === 0 ? "#C4B5FD" : undefined }}>
                  {d}
                </div>
              ))}
              <div className="hb-now" style={{ left: `${nowPos}%` }}>
                <i />
                <span>NOW</span>
              </div>
              {due && !marks.length && <div className="hb-timeempty">{duePending > 0 ? "Still checking D2L…" : "Nothing due this week"}</div>}
              {marks.map(({ d, left }, i) => (
                <button key={i} className="hb-mark" style={{ left: `${left}%`, top: i % 2 ? 58 : 41 }} onClick={() => send(`Make a game plan for ${d.title} in ${d.course}`)} title={`${d.title} · ${d.course}`}>
                  <i style={{ borderColor: dotFor(classOf(d.course)) }} />
                  <span>{d.title.length > 22 ? `${d.title.slice(0, 21)}…` : d.title}</span>
                </button>
              ))}
            </div>
          </section>

          <div className="hb-grid">
            <section className="hb-next" aria-label="Next up">
              {next ? (
                <>
                  <div className="hb-nextmain">
                    <div className="hb-kicker hb-purple">NEXT UP</div>
                    <h2>{next.title}</h2>
                    <div className="hb-meta">
                      <span>
                        <i style={{ background: dotFor(classOf(next.course)) }} />
                        {next.course}
                      </span>
                      <span>Due {next.due}</span>
                    </div>
                    <p>I can help you do it, do it for you, or teach it first. You always turn it in yourself.</p>
                    <div className="hb-row">
                      <button className="hb-primary" onClick={() => startNext("together")}>
                        Help me do it
                      </button>
                      <button className="hb-ghost" onClick={() => startNext("do")}>
                        Do it for me
                      </button>
                      <button className="hb-ghost" onClick={() => startNext("teach")}>
                        Teach me first
                      </button>
                    </div>
                  </div>
                  <div className="hb-count">
                    <b>
                      {hoursUntil(next.due_iso) != null && hoursUntil(next.due_iso)! >= 48 ? Math.round(hoursUntil(next.due_iso)! / 24) : hoursUntil(next.due_iso)}
                      <small>{hoursUntil(next.due_iso) != null && hoursUntil(next.due_iso)! >= 48 ? "d" : "h"}</small>
                    </b>
                    <span>UNTIL DUE</span>
                  </div>
                </>
              ) : (
                <div className="hb-nextmain">
                  <div className="hb-kicker hb-purple">NEXT UP</div>
                  <h2>{dueErr ? "Connect D2L" : due && duePending > 0 ? "Still checking D2L…" : due ? "You're all caught up" : "Checking D2L…"}</h2>
                  <p>{dueErr ? sub : duePending > 0 ? `I'm still checking ${duePending} of your due dates.` : "Nothing due soon. Want to get ahead? Ask me to quiz you on your last lecture."}</p>
                </div>
              )}
            </section>

            <section className="hb-card" aria-label="Grades">
              <div className="hb-cardhead">
                <span className="hb-kicker">GRADES</span>
                <span className="hb-muted">from D2L</span>
              </div>
              {classes.map((c) => (
                <button
                  key={c.id}
                  className="hb-grade"
                  onClick={() => {
                    setClassId(c.id);
                    setView("class");
                  }}
                >
                  <i style={{ background: dotFor(c) }} aria-hidden="true" />
                  <span>{c.name}</span>
                  <b>{pct(gradeOf(c.name))}</b>
                </button>
              ))}
            </section>
          </div>

          <div className="hb-grid2">
            <section className="hb-card" aria-label="This week">
              <div className="hb-cardhead">
                <span className="hb-kicker">COMING UP</span>
                <span className="hb-muted">click one to start it</span>
              </div>
              {week.slice(0, 7).map((d, i) => (
                <div key={i}>
                <button className="hb-due" aria-expanded={picking === `${d.course}|${d.title}`} onClick={() => setPicking((p) => (p === `${d.course}|${d.title}` ? null : `${d.course}|${d.title}`))}>
                  <span className="hb-when" style={{ color: whenShort(d.due_iso) === "TODAY" || whenShort(d.due_iso) === "TMRW" ? "#F5B544" : undefined }}>
                    {whenShort(d.due_iso)}
                  </span>
                  <i style={{ background: dotFor(classOf(d.course)) }} aria-hidden="true" />
                  <span className="hb-duetext">
                    <b>{d.title}</b>
                    <em>{d.course}</em>
                  </span>
                  <span className="hb-time2">{timeOf(d.due_iso)}</span>
                </button>
                {picking === `${d.course}|${d.title}` && <StartChoice item={{ title: d.title, course: d.course, due: d.due, kind: d.kind }} onPick={startItem} />}
                </div>
              ))}
              {due && !week.length && <p className="hb-empty">{duePending > 0 ? "Still checking D2L…" : "Nothing due in the next 10 days."}</p>}
            </section>
            <ActList acts={acts.slice(0, 5)} title="WHAT MILO DID" onAll={() => setView("did")} />
          </div>
            </>
          )}
        </div>
      )}

      {/* ================= CHAT ================= */}
      {view === "chat" && (
        <div className="hb-chat hb-rise">
          <div className="hb-thread">
            {!chat?.messages.length && !steps.length && !(base && isOut) && (
              <div className="hb-hero">
                <MiloFrog size={110} mood={working ? "think" : "wave"} outfit={outfit} />
                <h2>What should we get done?</h2>
                <p>I can see your classes, your due dates and your notes, and I can do the work, not just talk about it.</p>
              </div>
            )}
            {base && isOut && !chat?.messages.length && !steps.length && <p className="bx-sub" role="status">{running[0] ? `${running[0].what}, ${running[0].detail}` : "He's working. Each step shows up here."}</p>}
            {base && !!chat?.files?.length && <p className="bx-using">Using {chat.files.map((f) => f.title).join(", ")}{noRoom ? `. ${ROOM_LINE}` : ""}</p>}
            {chat?.messages.map((m, i) =>
              m.role === "user" ? (
                <div key={m.id ?? i} className="hb-you">
                  {base ? ownWords(m.text, classes) : m.text}
                </div>
              ) : m.role === "work" ? (
                <div key={m.id ?? i} className="hb-workdone">
                  <Ico d={I.check} size={13} w={2.4} />
                  {m.text}
                </div>
              ) : (
                <div key={m.id ?? i} className="hb-milo">
                  <div className="hb-mav" aria-hidden="true">
                    <MiloFrog size={34} mood="happy" outfit={outfit} />
                  </div>
                  <div className="hb-mtext">
                    {base && isRich(m.text) ? <Rich text={m.text} onLink={(u) => M.openUrl(u)} /> : <p>{m.text}</p>}
                    {base && m.made && <MadeCard M={M} made={m.made} className={nameOfClass(m.made.classId)} ways={waysFor(m.made)} onLink={(u) => M.openUrl(u)} again={madeN} onReady={i === chat.messages.length - 1 ? () => endRef.current?.scrollIntoView({ block: "end" }) : undefined} />}
                    {base && asksTest(chat.messages, i, now) && (
                      <div className="hb-choice" style={{ padding: "8px 0 4px" }} role="group" aria-label="Is it practice?">
                        {["It's practice", "My teacher allows it", "It's a real test"].map((t) => <button key={t} className="hb-ghost" onClick={() => send(t, true)}>{t}</button>)}
                      </div>
                    )}
                    {base && !m.made && i === chat.messages.length - 1 && m.text.length > 160 && <Ways list={wordWays(chat.title, m.text, classOfChat(chat, classes))} />}
                    <CopyLine text={m.text} />
                  </div>
                </div>
              )
            )}
            {steps.length > 0 && (
              <div className="hb-steps" aria-live="polite">
                {steps.map((s, i) => (
                  <div key={i} className={`hb-step ${s.state}`}>
                    {s.state === "done" || (base && answered && !isOut) ? <Ico d={I.check} size={13} w={2.6} /> : <span className="hb-spin" aria-hidden="true" />}
                    <span>{s.text}</span>
                  </div>
                ))}
              </div>
            )}
            <div ref={endRef} />
          </div>
          {(working || steps.length > 0) && (
            <aside className="hb-watch" aria-label="Milo is working">
              <div className="hb-cardhead">
                <span className="hb-kicker hb-purple">
                  <i className="hb-live" aria-hidden="true" />
                  WATCH MILO WORK
                </span>
              </div>
              <div className="hb-watchlog">
                {steps.slice(-6).map((s, i) => (
                  <div key={i} className={s.state}>
                    <span>{new Date(s.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}</span>
                    {s.text}
                  </div>
                ))}
                {!steps.length && <div className="doing">{running[0]?.what ?? "Working…"}</div>}
              </div>
              <div className="hb-row">
                <button className="hb-ghost hb-sm" onClick={stopAll}>
                  <Ico d={I.stop} size={13} /> Stop
                </button>
                <button className="hb-ghost hb-sm" onClick={stopAll}>
                  Take over
                </button>
              </div>
              {paper?.url && (
                <button className="hb-ghost hb-sm" onClick={() => M.openUrl(paper.url!)}>
                  Open the Google Doc
                </button>
              )}
            </aside>
          )}
        </div>
      )}

      {/* ================= CLASS ================= */}
      {view === "class" && cls && classPage()}

      {/* ================= WHAT MILO DID ================= */}
      {view === "did" && (
        <DidPage
          acts={acts}
          now={now}
          filter={didFilter}
          setFilter={setDidFilter}
          sel={didSel}
          setSel={setDidSel}
          outfit={outfit}
        />
      )}

      {/* ================= MILO'S ROOM ================= */}
      {view === "milo" && (
        <div className="hb-page hb-rise">
          <section className="hb-room" aria-label="Milo">
            <MiloFrog size={230} mood={growth.level > 1 ? "happy" : "wave"} outfit={outfit} title="Milo" />
            <div className="hb-roomtext">
              <div className="hb-bubble">
                {growth.xp
                  ? `We've done ${growth.stepsDone} step${growth.stepsDone === 1 ? "" : "s"} and ${growth.focusDays} lock-in day${growth.focusDays === 1 ? "" : "s"} together. ${growth.toNext ? `${growth.toNext} more XP and I hit level ${growth.level + 1}.` : "I'm maxed out. Legend."}`
                  : "Finish one step of a game plan or lock in for 10 minutes and I start growing."}
              </div>
              <div className="hb-roomname">
                <h1>Milo</h1>
                <span>
                  Level {growth.level} · {growth.name}
                </span>
              </div>
              <div className="hb-xp">
                <span className="hb-xpbar" aria-hidden="true">
                  <i style={{ width: `${Math.round(growth.pct * 100)}%` }} />
                </span>
                <b>{growth.toNext ? `${growth.xp - growth.floor} / ${growth.ceil - growth.floor} XP` : `${growth.xp} XP`}</b>
              </div>
              <div className="hb-row">
                <button className="hb-primary" onClick={() => send("Lock in for 45 minutes")}>
                  Lock in for {XP.focusDay} XP
                </button>
                {next && (
                  <button className="hb-ghost" onClick={() => startNext("together")}>
                    Start {next.title}
                  </button>
                )}
                <button className="hb-ghost" onClick={() => setSharing(true)}>
                  Share Milo
                </button>
              </div>
            </div>
          </section>

          <div className="hb-grid2">
            <section className="hb-card" aria-label="School colors">
              <div className="hb-cardhead">
                <span className="hb-kicker">SCHOOL COLORS</span>
                <span className="hb-muted">Milo wears your school's colors</span>
              </div>
              <SchoolPicker />
            </section>

            <section className="hb-card" aria-label="Streak">
              <div className="hb-cardhead">
                <span className="hb-kicker">STREAK</span>
                <span className="hb-muted">days with 10+ focused minutes</span>
              </div>
              <div className="hb-streak">
                <b>{growth.streak}</b>
                <span>day{growth.streak === 1 ? "" : "s"}</span>
              </div>
              <div className="hb-week">
                {growth.week.map((d, i) => (
                  <div key={i} className={`hb-sday ${d.on ? "on" : ""} ${d.today ? "today" : ""}`}>
                    <i aria-hidden="true" />
                    <span>{d.label}</span>
                  </div>
                ))}
              </div>
              <p className="hb-muted">{growth.week[6].on ? "Today counts. See you tomorrow." : "Lock in for 10 minutes today to keep it going."}</p>
            </section>
          </div>

          <section className="hb-card" aria-label="How Milo grows">
            <div className="hb-cardhead">
              <span className="hb-kicker">HOW MILO GROWS</span>
            </div>
            <div className="hb-set">
              <div>
                <b>Finish a step of a game plan</b>
              </div>
              <em className="hb-plus">+{XP.step}</em>
            </div>
            <div className="hb-set">
              <div>
                <b>Lock in for 10+ minutes in a day</b>
              </div>
              <em className="hb-plus">+{XP.focusDay}</em>
            </div>
            <p className="hb-muted">Opening the app doesn't count, and neither does “Do it for me.”</p>
          </section>

          <section className="hb-card" aria-label="Moments Milo remembers">
            <div className="hb-cardhead">
              <span className="hb-kicker">MOMENTS MILO REMEMBERS</span>
              <span className="hb-muted">click one to share it</span>
            </div>
            {moments.map((m) => (
              <div key={m.id} className="hb-moment">
                <MiloFrog size={48} mood={m.mood} outfit={outfit} />
                <div>
                  <b>{m.what}</b>
                  <span>{m.when}</span>
                </div>
                <button className="hb-mini" onClick={() => (setShareFirst(m.id), setSharing(true))}>
                  Share
                </button>
              </div>
            ))}
            {!moments.length && <p className="hb-muted">Your first finished game plan or lock-in shows up here.</p>}
          </section>
        </div>
      )}

      {/* ================= SETTINGS ================= */}
      {view === "settings" && (
        <div className="hb-page hb-rise hb-settings">
          {!base && <h1 className="hb-h1">Settings</h1>}

          {/* checkup first: "Fix it" lands here, and the Pause switch below must never be the first thing under your finger */}
          <Checkup all items={check} busy={checking} onFix={(i) => void fixCheck(i)} onRun={() => void runCheckup()} />

          <section className={`hb-pause ${paused?.on ? "on" : ""}`} aria-label="Pause Milo">
            <MiloFrog size={84} mood={paused?.on ? "sleep" : "happy"} outfit={outfit} />
            <div className="hb-pausetext">
              <b>{paused?.on ? `Milo is paused${paused.until ? ` until ${new Date(paused.until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}` : "Milo is on"}</b>
              <span>
                {paused?.on
                  ? "He isn't looking at your screen, listening, or running anything. Jobs that were going stopped where they were."
                  : "He only looks at your screen when you ask or while a job you started runs, and only listens after “Milo…”."}
              </span>
              {!paused?.on && (
                <div className="hb-row">
                  <button className="hb-ghost hb-sm" onClick={() => void M.pause.set(true, 60).then(setPaused)}>
                    Pause 1 hour
                  </button>
                  <button
                    className="hb-ghost hb-sm"
                    onClick={() => {
                      const t = new Date();
                      t.setDate(t.getDate() + 1);
                      t.setHours(8, 0, 0, 0);
                      void M.pause.set(true, Math.round((t.getTime() - Date.now()) / 60e3)).then(setPaused);
                    }}
                  >
                    Until tomorrow 8 AM
                  </button>
                </div>
              )}
            </div>
            <button
              role="switch"
              aria-checked={!!paused?.on}
              aria-label="Pause Milo"
              className={`hb-switch hb-switch-warn ${paused?.on ? "on" : ""}`}
              onClick={() => void M.pause.set(!paused?.on).then(setPaused)}
            >
              <i aria-hidden="true" />
            </button>
          </section>


          <section className="hb-card" aria-label="Check this beta">
            <div className="hb-set">
              <div>
                <b>
                  Check this <em className="hb-setstate">beta</em>
                </b>
                <span>
                  {prefs?.preflight
                    ? "On. “Milo, check this” checks your work against the rubric you copied (or instructions on screen) and labels each thing Fix, Check, or Can't tell."
                    : "Off. “Check my work” just looks for mistakes. Turn on to also check against the rubric."}
                </span>
              </div>
              <button role="switch" aria-checked={!!prefs?.preflight} aria-label="Check this beta" className={`hb-switch ${prefs?.preflight ? "on" : ""}`} onClick={() => setPref({ preflight: !prefs?.preflight })}>
                <i aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="hb-card" aria-label="Demo mode">
            <div className="hb-set">
              <div>
                <b>Demo mode</b>
                <span>Shows a sample student's week, so your own classes and grades aren't on screen.</span>
              </div>
              <button role="switch" aria-checked={DEMO} aria-label="Demo mode" className={`hb-switch ${DEMO ? "on" : ""}`} onClick={() => setDemo(!DEMO)}>
                <i aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="hb-card" aria-label="What Milo can see and do">
            <div className="hb-cardhead">
              <span className="hb-kicker">WHAT MILO CAN SEE AND DO</span>
              <span className="hb-muted">your Mac asks for each one once</span>
            </div>
            {(
              [
                ["screen", "Screen", "So he can see the question you're stuck on. Only when you ask, or while a job you started runs.", perms?.screen],
                ["mic", "Microphone", "For “Milo, …” and lecture notes. He ignores everything that doesn't start with his name.", perms?.mic],
                ["hands", "Clicking and typing", "So he can do things for you. Anything that submits, sends, buys or deletes waits for your yes.", perms?.hands],
              ] as const
            ).map(([kind, label, why, on]) => (
              <div className="hb-set" key={kind}>
                <div>
                  <b>
                    <i className={`hb-dot ${paused?.on ? "" : on ? "ok" : "off"}`} aria-hidden="true" />
                    {label}
                    <em className="hb-setstate">{paused?.on ? "paused" : on == null ? "" : on ? "allowed" : "off"}</em>
                  </b>
                  <span>{why}</span>
                </div>
                {on === false && (
                  <button className="hb-ghost hb-sm" onClick={() => void M.permAsk(kind).then(() => M.perms().then(setPerms))}>
                    Turn on
                  </button>
                )}
              </div>
            ))}
            <div className="hb-set">
              <div>
                <b>Type worksheet answers in for me</b>
                <span>
                  {prefs?.autofill
                    ? "On. “Do this worksheet” fills in the answers. Say “show me the answers” anytime and I'll just show them."
                    : "Off. I show each answer and how I got it, and you type it in. Say “fill it in” and I will."}
                </span>
              </div>
              <button
                role="switch"
                aria-checked={!!prefs?.autofill}
                aria-label="Type worksheet answers in for me"
                className={`hb-switch ${prefs?.autofill ? "on" : ""}`}
                onClick={() => setPref({ autofill: !prefs?.autofill })}
              >
                <i aria-hidden="true" />
              </button>
            </div>
            <div className="hb-set">
              <div>
                <b>Milo's voice</b>
                <span>
                  {prefs?.voiceEngine === "elevenlabs"
                    ? "Cloud voice. Uses the internet for every line."
                    : "Made on this Mac: free, private, works offline. The first time, it downloads in the background (about 100 MB); until then the cloud voice speaks."}
                </span>
              </div>
              <select
                aria-label="Milo's voice"
                className="hb-select"
                value={prefs?.voiceEngine === "elevenlabs" ? "elevenlabs" : prefs?.kokoroVoice ?? DEFAULT_KOKORO_VOICE}
                onChange={(e) => setPref(e.target.value === "elevenlabs" ? { voiceEngine: "elevenlabs" } : { voiceEngine: "kokoro", kokoroVoice: e.target.value })}
              >
                {Object.entries(KOKORO_VOICES).map(([id, v]) => (
                  <option key={id} value={id}>
                    {v.label}
                  </option>
                ))}
                <option value="elevenlabs">Cloud voice</option>
              </select>
            </div>
            <div className="hb-set">
              <div>
                <b>Turn lectures into text on this Mac</b>
                <span>
                  {prefs?.localLecture === false
                    ? "Off. Class audio goes to the cloud to be turned into text."
                    : "On. Class audio stays on this Mac. If that ever fails, I use the cloud so you still get your notes."}
                </span>
              </div>
              <button
                role="switch"
                aria-checked={prefs?.localLecture !== false}
                aria-label="Turn lectures into text on this Mac"
                className={`hb-switch ${prefs?.localLecture !== false ? "on" : ""}`}
                onClick={() => setPref({ localLecture: prefs?.localLecture === false })}
              >
                <i aria-hidden="true" />
              </button>
            </div>
            <p className="hb-muted hb-promiseline">I ask before anything gets turned in, sent, bought or deleted. Everything I do shows up in What Milo did, with Undo where it's possible. Crash reports never include what's on your screen or what you say.</p>
          </section>

          <section className="hb-card" aria-label="Connections">
            <div className="hb-cardhead">
              <span className="hb-kicker">CONNECTIONS</span>
            </div>
            <div className="hb-set">
              <div>
                <b>
                  <i className={`hb-dot ${d2l?.ok ? "ok" : "off"}`} aria-hidden="true" />
                  D2L Brightspace
                </b>
                <span>{d2l?.ok ? `Due dates, grades and syllabi, through ${d2l.via === "chrome" ? "your Chrome sign-in" : "Milo's own sign-in"}. Checks every 10 minutes while Home is open.` : portal ? "Signed out. Sign in to D2L in Chrome and I'll pick it up." : "Not set up yet."}</span>
              </div>
              <div className="hb-row" style={portal ? undefined : { display: "none" }}>
                <button
                  className="hb-ghost hb-sm"
                  disabled={trying}
                  onClick={() => {
                    setTrying(true);
                    void Promise.all([M.d2lCheck(portal).then((c) => (setD2l({ ok: c.ok, via: c.via }), c.ok), () => false), loadDue()]).then(([ok]) => (setTrying(false), setSchoolSay(ok ? "Checked just now. It's working." : "I couldn't get in. Sign in to D2L in Chrome, then press Recheck.")));
                  }}
                >
                  {trying ? "Checking" : "Recheck"}
                </button>
                {portal && (
                  <button
                    className="hb-ghost hb-sm"
                    onClick={() => {
                      if (!window.confirm("Turn off D2L? Milo stops reading your due dates and grades until you set it up again.")) return;
                      try {
                        localStorage.removeItem("milo.portal"); // (Milo on the screen hears it and lets go of it too)
                        if (feedOfPortal(localStorage.getItem("milo.feed") ?? "", portal)) localStorage.removeItem("milo.feed"); // (D2L's own calendar link reads due dates as well)
                      } catch {
                        /* ignore */
                      }
                      location.reload();
                    }}
                  >
                    Turn off
                  </button>
                )}
              </div>
              {!portal && (
                <form className="hb-teach" onSubmit={(e) => (e.preventDefault(), void connectTo())}>
                  <label htmlFor="hb-school" className="hb-sr">
                    Your school, or its D2L address
                  </label>
                  <input id="hb-school" value={address} autoComplete="off" spellCheck={false} placeholder="TCU, or your school's D2L address" onChange={(e) => setAddress(e.target.value)} />
                  <button className="hb-primary hb-sm" type="submit" disabled={!address.trim()}>
                    Connect
                  </button>
                </form>
              )}
            </div>
            {schoolSay && <p className="hb-muted" role="status">{schoolSay}</p>}
            <div className="hb-set">
              <div>
                <b>
                  <i className={`hb-dot ${google?.connected ? "ok" : "off"}`} aria-hidden="true" />
                  Google
                </b>
                <span role="status">{google?.connected ? `Calendar, Gmail drafts and Docs as ${google.email}. Sending and adding always wait for your yes.` : googleBusy ? GOOGLE_WAIT : googleMsg || "Calendar, Gmail drafts and Docs."}</span>
              </div>
              {google?.connected ? (
                <button
                  className="hb-ghost hb-sm"
                  onClick={() => {
                    if (window.confirm("Disconnect Google? Milo won't see your calendar, Gmail or Docs until you connect again.")) void M.googleDisconnect().then(setGoogle);
                  }}
                >
                  Disconnect
                </button>
              ) : (
                <button className="hb-ghost hb-sm" onClick={() => void joinGoogle()}>
                  Connect
                </button>
              )}
            </div>
          </section>

          <section className="hb-card" aria-label="Lecture listener">
            <div className="hb-cardhead">
              <span className="hb-kicker">LECTURE LISTENER</span>
              <span className="hb-muted">say “Milo, listen to class”</span>
            </div>
            {classes.map((c) => {
              const on = !(prefs?.noRecord ?? []).includes(c.id);
              return (
                <div className="hb-set" key={c.id}>
                  <div>
                    <b>
                      <i className="hb-dot" style={{ background: dotFor(c) }} aria-hidden="true" />
                      {c.name}
                    </b>
                    <span>{on ? "Milo takes notes when you ask" : "Milo never listens in this class"}</span>
                  </div>
                  <button
                    role="switch"
                    aria-checked={on}
                    aria-label={`Lecture notes in ${c.name}`}
                    className={`hb-switch ${on ? "on" : ""}`}
                    onClick={() => setPref({ noRecord: on ? [...(prefs?.noRecord ?? []), c.id] : (prefs?.noRecord ?? []).filter((x) => x !== c.id) })}
                  >
                    <i aria-hidden="true" />
                  </button>
                </div>
              );
            })}
            {!classes.length && <p className="hb-muted">Your classes show up here once D2L is connected.</p>}
            <p className="hb-muted hb-promiseline">
              Say “Milo, listen to class” to start. Turn off any class you never want recorded. In class, tap “Not in this class” on the listening badge to delete the recording on the spot. Audio is deleted once your notes are made.
            </p>
          </section>

          <section className="hb-card" aria-label="Notifications">
            <div className="hb-cardhead">
              <span className="hb-kicker">NOTIFICATIONS</span>
              <span className="hb-muted">when you're at the Mac, Milo just tells you out loud</span>
            </div>
            <div className="hb-set">
              <div>
                <b>When a job finishes or needs you</b>
                <span>A Mac notification if you've walked away, so you can come back to it.</span>
              </div>
              <button role="switch" aria-checked={!!prefs?.notifyAway} aria-label="Job notifications" className={`hb-switch ${prefs?.notifyAway ? "on" : ""}`} onClick={() => setPref({ notifyAway: !prefs?.notifyAway })}>
                <i aria-hidden="true" />
              </button>
            </div>
            <div className="hb-set">
              <div>
                <b>Quiet hours</b>
                <span>
                  No notifications from{" "}
                  <select aria-label="Quiet hours start" className="hb-select" value={prefs?.quietFrom ?? 23} disabled={!prefs?.quiet} onChange={(e) => setPref({ quietFrom: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {new Date(2026, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" })}
                      </option>
                    ))}
                  </select>{" "}
                  to{" "}
                  <select aria-label="Quiet hours end" className="hb-select" value={prefs?.quietTo ?? 8} disabled={!prefs?.quiet} onChange={(e) => setPref({ quietTo: Number(e.target.value) })}>
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {new Date(2026, 0, 1, h).toLocaleTimeString("en-US", { hour: "numeric" })}
                      </option>
                    ))}
                  </select>
                </span>
              </div>
              <button role="switch" aria-checked={!!prefs?.quiet} aria-label="Quiet hours" className={`hb-switch ${prefs?.quiet ? "on" : ""}`} onClick={() => setPref({ quiet: !prefs?.quiet })}>
                <i aria-hidden="true" />
              </button>
            </div>
          </section>

          <section className="hb-card" aria-label="Account">
            <div className="hb-cardhead">
              <span className="hb-kicker">ACCOUNT</span>
            </div>
            <AccountCard M={M} acct={acct} onAcct={setAcct} />
            <MonthBar M={M} who={`${acct?.signedIn} ${acct?.email}`} />
            <div className="hb-set">
              <div>
                <b>Plan</b>
                <span>Milo beta. Billing and plans turn on at launch.</span>
              </div>
            </div>
            {base && acct?.email && keptLine(kept) && (
              <div className="hb-set">
                <div>
                  <b>Your chats</b>
                  <span>{noRoom ? `${ROOM_LINE} ` : ""}{keptLine(kept)}</span>
                </div>
              </div>
            )}
            {base && !DEMO && acct?.signedIn && !acct.guest && !acct.restarting && <DeleteAccount M={M} email={acct.email} />}
          </section>

          {base && !DEMO && <PhoneCard M={M} email={!!acct?.signedIn && !acct.guest} said={phone} />}

          <section className="hb-card" aria-label="What Milo knows about you">
            <div className="hb-cardhead">
              <span className="hb-kicker">WHAT MILO KNOWS ABOUT YOU</span>
              <button
                className="hb-link hb-danger"
                onClick={() => {
                  if (window.confirm("Make Milo forget everything he's learned about you? Your classes and files stay. This can't be undone.")) (forgotNow(), driver.current?.changed(), void M.forgetAll().then(() => setMems([])));
                }}
              >
                Forget everything
              </button>
            </div>
            {(mems ?? []).slice(0, 12).map((m, i) => (
              <div className="hb-set" key={i}>
                <div>
                  <span className="hb-memline">{m}</span>
                </div>
              </div>
            ))}
            {mems && !mems.length && <p className="hb-muted">Nothing yet. I learn as we talk, like your classes, your exams and what you find hard.</p>}
            <form
              className="hb-teach"
              onSubmit={(e) => {
                e.preventDefault();
                const f = teach.trim();
                if (!f) return;
                void M.remember(f).then(() => M.memories().then(setMems));
                setTeach("");
              }}
            >
              <label htmlFor="hb-teach" className="hb-sr">
                Teach Milo something about you
              </label>
              <input id="hb-teach" value={teach} onChange={(e) => setTeach(e.target.value)} placeholder="Teach Milo something, like “I study best after 9 PM”" />
              <button className="hb-ghost hb-sm" type="submit">
                Remember
              </button>
            </form>
          </section>

          <section className="hb-card" aria-label="More">
            {!base && <div className="hb-set">
              <div>
                <b>Milo's look</b>
                <span>Unlock outfits by studying</span>
              </div>
              <button className="hb-ghost hb-sm" onClick={() => setView("milo")}>
                Wardrobe
              </button>
            </div>}
            {base && !DEMO && (
              <div className="hb-set">
                <div>
                  <b>The first five minutes</b>
                  <span>See the welcome again. Nothing you have is changed.</span>
                </div>
                <button className="hb-ghost hb-sm" onClick={() => (newChat(), (viewWas.current = "home"), first.again())}>
                  Show it
                </button>
              </div>
            )}
            <div className="hb-set">
              <div>
                <b>Shortcuts</b>
                <span>Talk to Milo: ⌘⇧Space · Look at my screen: ⌘⇧Y · Pick an area: ⌘⇧2 · Open Aevos: ⌘⇧H · Search: ⌘K</span>
              </div>
            </div>
            <div className="hb-set">
              <div>
                <b>Feedback</b>
                <span>Something broke, or an idea? It goes straight to Jake.</span>
              </div>
              <button className="hb-ghost hb-sm" onClick={() => send("Report a bug")}>
                Send
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
  const layers = (
    <>
      {sharing && (
        <ShareSheet
          moments={(() => {
            const extra: Moment[] = moments.map((x) => ({ id: x.id, kicker: x.kicker, big: x.big, small: x.small, mood: x.mood, from: "#5B2FB0", to: "#2A1452" }));
            const all = [...shareMoments, ...extra];
            const first = all.find((x) => x.id === shareFirst);
            return (first ? [first, ...all.filter((x) => x !== first)] : all).slice(0, 4);
          })()}
          outfit={outfit}
          onClose={() => (setSharing(false), setShareFirst(null))}
        />
      )}

      {/* ================= LEVEL UP ================= */}
      {levelUp && (
        <div className="hb-approve-wrap" onClick={() => (markLevelSeen(levelUp), setLevelUp(null))}>
          <section className="hb-levelup" role="dialog" aria-label={`Milo reached level ${levelUp}`} onClick={(e) => e.stopPropagation()}>
            <MiloFrog size={170} mood="celebrate" outfit={outfit} />
            <span className="hb-kicker hb-purple">LEVEL UP</span>
            <h2>Milo hit level {levelUp}!</h2>
            <p>
              {growth.name}.{" "}
              {OUTFITS.filter((o) => o.level > levelFrom && o.level <= levelUp).length
                ? `New outfit unlocked: ${OUTFITS.filter((o) => o.level > levelFrom && o.level <= levelUp).map((o) => o.label).join(", ")}.`
                : "All from real studying. Keep going."}
            </p>
            <div className="hb-row">
              {OUTFITS.filter((o) => o.level > levelFrom && o.level <= levelUp).slice(0, 1).map((o) => (
                <button key={o.id} className="hb-primary" onClick={() => (pickOutfit(o.id), markLevelSeen(levelUp), setLevelUp(null))}>
                  Put on the {o.label.toLowerCase()}
                </button>
              ))}
              <button className="hb-ghost" onClick={() => (markLevelSeen(levelUp), setLevelUp(null), setShareFirst("level"), setSharing(true))}>
                Share it
              </button>
              <button className="hb-ghost" onClick={() => (markLevelSeen(levelUp), setLevelUp(null))}>
                Nice
              </button>
            </div>
          </section>
        </div>
      )}

      {/* ================= NEEDS YOUR YES ================= */}
      {job?.status === "needs_you" && job.question && (
        <ApprovalCard
          key={`${job.id}:${job.question}`}
          job={job}
          outfit={outfit}
          onYes={() => void M.jobResume(true).then((j) => j && setJob(j))}
          onLook={() => setView("chat")}
          onNo={() => void M.jobStop().then(() => setJob((j) => (j ? { ...j, status: "stopped" } : j)))}
        />
      )}

      {/* ================= UNDO BAR ================= */}
      {toast && (
        <div className="hb-toast" role="status">
          <Ico d={I.check} size={15} w={2.4} />
          <span>{toast.title}</span>
          <button
            onClick={() => {
              const id = toast.id;
              const said = async (r: Awaited<ReturnType<typeof M.activity.undo>>) => {
                if (!r) return;
                !r.ok && setNotice(r.text);
                if (r.ok && (await M.activity.list()).find((a) => a.id === id)?.undoNote) setNotice(r.text); // (only part of it came back: said too)
              };
              void M.activity.undo(id).then(said).catch(() => setNotice("I couldn't undo that. Try again."));
              setToast(null);
            }}
          >
            Undo
          </button>
        </div>
      )}

      {monthSay && !(base && view === "home" && !guest && month && month.level !== "ok") && ( // (new Home has the line under the box already)
        <div className="hb-toast" role="status">
          <span>{monthSay}</span>
          {guest && <button onClick={() => (setMonthSay(""), toAccount())}>{SAY.signin}</button>}
          <button onClick={() => setMonthSay("")}>Okay</button>
        </div>
      )}

      {notice && (
        <div className="hb-toast" role="alert">
          <span>{notice}</span>
          <button onClick={() => setNotice("")}>Okay</button>
        </div>
      )}

      {/* ================= ⌘K ================= */}
      {overlay === "cmdk" && !base && (
        <CommandBar
          onClose={() => setOverlay(null)}
          items={[
            ...(next ? [{ group: "DO", label: `Start ${next.title}`, hint: "↵", run: () => startNext("together") }] : []),
            { group: "DO", label: "Write a paper on…", hint: "", run: () => (setOverlay(null), setView("chat"), setDraft("Write a 3 page paper on "), window.setTimeout(() => inputRef.current?.focus(), 30)) },
            { group: "DO", label: "Listen to my lecture", hint: "", run: () => send("Listen to my lecture") },
            { group: "DO", label: "What's due this week?", hint: "", run: () => send("What's due this week?") },
            { group: "DO", label: "Talk to Milo", hint: "⌘⇧Space", run: openVoice },
            { group: "DO", label: "Lock in for 50 minutes", hint: "", run: () => send("Lock in for 50 minutes") },
            ...classes.map((c) => ({ group: "CLASSES", label: c.name, hint: pct(gradeOf(c.name)), run: () => (setOverlay(null), setClassId(c.id), setView("class")) })),
            ...chats.slice(0, 20).map((c) => ({ group: "CHATS", label: c.title, hint: "", run: () => (setOverlay(null), setChatId(c.id), setView("chat")) })),
          ]}
          onAsk={send}
        />
      )}

      {/* ================= VOICE ================= */}
      {overlay === "voice" && !base && (
        <div className="hb-voice" role="dialog" aria-label="Voice mode">
          <div className="hb-kicker hb-purple">{voiceLines.length && voiceLines[voiceLines.length - 1].who === "milo" ? "MILO" : "LISTENING"}</div>
          <div className="hb-orb" aria-hidden="true">
            <MiloFrog size={150} mood={voiceLines.length && voiceLines[voiceLines.length - 1].who === "milo" ? "happy" : "listen"} outfit={outfit} />
          </div>
          <div className="hb-wave" aria-hidden="true">
            {Array.from({ length: 28 }, (_, i) => (
              <i key={i} style={{ animationDuration: `${0.7 + ((i * 37) % 9) / 10}s`, animationDelay: `${((i * 53) % 10) / 10}s` }} />
            ))}
          </div>
          <div className="hb-vlines">
            {voiceLines.slice(-2).map((l, i) => (
              <p key={i} className={l.who}>
                {l.who === "you" ? `“${l.text}”` : l.text}
              </p>
            ))}
            {!voiceLines.length && <p className="you">Say anything. “What's due this week?”</p>}
          </div>
          <div className="hb-row">
            <button className="hb-ghost" onClick={() => M.home.talk()}>
              Talk again
            </button>
            <button className="hb-ghost" onClick={() => setOverlay(null)}>
              End voice
            </button>
          </div>
        </div>
      )}
    </>
  );

  // ---------------- the new Home base ----------------
  if (!baseSaid) return <div className="hb hb--base" />; // (a moment on a brand new Mac: which look it is)
  if (base) return newHome();

  // ---------------- render ----------------
  return (
    <div className="hb">
      {working && <div className="hb-edge" aria-hidden="true" />}
      <aside className="hb-side">
        <div className="hb-brand">
          <MiloFrog size={30} outfit={outfit} mood={paused?.on ? "sleep" : working ? "think" : "idle"} />
          <span className="hb-word">milo</span>
        </div>
        <button className="hb-new" onClick={newChat}>
          <Ico d={I.plus} />
          <span>New chat</span>
          <kbd>⌘N</kbd>
        </button>
        <button className="hb-search" onClick={() => setOverlay("cmdk")}>
          <Ico d={I.search} />
          <span>Search or do anything</span>
          <kbd>⌘K</kbd>
        </button>
        <nav className="hb-nav" aria-label="Main">
          <button className={view === "today" ? "on" : ""} onClick={() => setView("today")}>
            <Ico d={I.cal} />
            <span>Today</span>
            {duePending === 0 && thisWeek.length > 0 && <em>{thisWeek.length}</em>}
          </button>
          <button className={view === "chat" ? "on" : ""} onClick={() => setView("chat")}>
            <Ico d={I.chat} />
            <span>Chat with Milo</span>
            {working && <i className="hb-live" aria-label="working" />}
          </button>
          <button className={view === "did" ? "on" : ""} onClick={() => setView("did")}>
            <Ico d={I.clock} />
            <span>What Milo did</span>
          </button>
          <button className={view === "settings" ? "on" : ""} onClick={() => setView("settings")}>
            <Ico d={I.gear} />
            <span>Settings</span>
          </button>
        </nav>
        <div className="hb-group">
          <div className="hb-label">CLASSES</div>
          {classes.map((c) => (
            <button
              key={c.id}
              className={`hb-cls ${view === "class" && classId === c.id ? "on" : ""}`}
              onClick={() => {
                setClassId(c.id);
                setView("class");
              }}
            >
              <i style={{ background: dotFor(c) }} aria-hidden="true" />
              <span>{c.name}</span>
              <b>{pct(gradeOf(c.name))}</b>
            </button>
          ))}
          {!classes.length && <p className="hb-empty">Classes show up once D2L is connected.</p>}
        </div>
        <div className="hb-group hb-recent">
          <div className="hb-label">RECENT</div>
          {chats.slice(0, 8).map((c) => (
            <button
              key={c.id}
              className={chatId === c.id && view === "chat" ? "on" : ""}
              onClick={() => {
                setChatId(c.id);
                setView("chat");
              }}
            >
              <span>{c.title}</span>
            </button>
          ))}
        </div>
        <div className="hb-me">
          <div className="hb-avatar" aria-hidden="true">
            {(localStorage.getItem("milo.name") || "You").slice(0, 2).toUpperCase()}
          </div>
          <div className="hb-mename">
            <b>{localStorage.getItem("milo.name") || "You"}</b>
            <span>{d2l?.ok ? `D2L via ${d2l.via === "chrome" ? "Chrome" : "Milo"}` : "D2L not connected"}</span>
          </div>
          <button className="hb-ico" aria-label="Settings" onClick={() => setView("settings")}>
            <Ico d={I.gear} size={17} w={1.7} />
          </button>
        </div>
      </aside>

      <main className="hb-main">
        <header className="hb-top">
          <div className="hb-crumb">
            {view === "today" && `TODAY  ·  ${new Date(now).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }).toUpperCase()}  ·  ${new Date(now).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`}
            {view === "chat" && `CHAT  ·  ${(chat?.title ?? "NEW").toUpperCase()}`}
            {view === "class" && `CLASSES  ·  ${(cls?.name ?? "").toUpperCase()}`}
            {view === "did" && "WHAT MILO DID"}
            {view === "settings" && "SETTINGS"}
            {view === "milo" && "MILO'S ROOM"}
          </div>
          <div className="hb-pills">
            <span className="hb-pill">
              <i style={{ background: d2l?.ok ? "#3DD68C" : "#F2555A" }} />
              D2L
            </span>
            <span className="hb-pill">
              <i style={{ background: google?.connected ? "#3DD68C" : "#5A5A63" }} />
              Google
            </span>
            <button className="hb-pill hb-btnpill" onClick={() => send("Lock in for 50 minutes")}>
              <Ico d={I.lock} size={13} w={2} />
              Lock in
            </button>
          </div>
        </header>

        <div className="hb-scroll">{pages}</div>

        {/* ================= COMPOSER ================= */}
        {view !== "did" && view !== "settings" && view !== "milo" && (
          <div className="hb-compose">
            {(view === "today" || !chat?.messages.length) && (
              <div className="hb-chips">
                {chips.map((c) => (
                  <button
                    key={c}
                    className="hb-chip"
                    onClick={() => {
                      if (c.endsWith("…")) {
                        setDraft(c.replace(/…$/, ""));
                        inputRef.current?.focus();
                      } else send(c);
                    }}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
            <div className="hb-box">
              <label htmlFor="hb-ask" className="hb-sr">
                Ask Milo
              </label>
              <textarea
                id="hb-ask"
                ref={inputRef}
                rows={1}
                value={draft}
                placeholder={view === "class" && cls ? `Ask about ${cls.name}…` : "Ask Milo, or tell him to do something…"}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(view === "class" && cls && !/\b(class|course)\b/i.test(draft) ? `${draft} (for ${cls.name})` : draft);
                  }
                }}
              />
              <div className="hb-boxrow">
                <button className="hb-ico" aria-label="Look at my screen" onClick={() => send("Look at my screen and help me with this")}>
                  <Ico d={I.screen} size={17} />
                </button>
                <span className="hb-hint">knows your D2L, calendar and notes</span>
                <span className="hb-flex" />
                <button className="hb-mic" aria-label="Talk to Milo" onClick={openVoice}>
                  <Ico d={I.mic} size={18} />
                </button>
                <button className="hb-send" aria-label="Send" disabled={!draft.trim()} onClick={() => send(draft)}>
                  <Ico d={I.up} size={18} w={2.2} />
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {layers}
    </div>
  );
}

/** Milo stopped right before something that can't be taken back (submit, send, buy, post, delete). */
function ApprovalCard({ job, outfit, onYes, onLook, onNo }: { job: MiloJob; outfit: FrogOutfit; onYes: () => void; onLook: () => void; onNo: () => void }) {
  const done = job.steps.filter((s) => s.status === "done").length;
  const nextStep = job.steps.find((s) => s.status !== "done" && s.status !== "skipped");
  const [busy, setBusy] = useState(false);
  return (
    <div className="hb-approve-wrap">
      <section className="hb-approve" role="alertdialog" aria-labelledby="hb-approve-q" aria-describedby="hb-approve-what">
        <div className="hb-approve-head">
          <MiloFrog size={36} mood="think" outfit={outfit} />
          MILO NEEDS YOUR YES
        </div>
        <div className="hb-approve-body">
          <h2 id="hb-approve-q">{job.question}</h2>
          <p className="hb-muted">
            {job.goal.replace(/^In Chrome, /, "").slice(0, 140)} · {done} of {job.steps.length} steps done
          </p>
          {nextStep && (
            <div className="hb-approve-what" id="hb-approve-what">
              <span className="hb-kicker">WHAT I'LL DO IF YOU SAY YES</span>
              <p>{nextStep.do.split("\n")[0]}</p>
            </div>
          )}
          <p className="hb-approve-note">Things that get turned in, sent or bought usually can't be taken back. That's why I stopped to ask.</p>
          <div className="hb-row">
            <button
              className="hb-primary hb-big"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                onYes();
              }}
            >
              {busy ? "Going…" : "Yes, go ahead"}
            </button>
            <button className="hb-ghost" onClick={onLook}>
              Show me first
            </button>
            <button className="hb-ghost" onClick={onNo}>
              Not now
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

const PROOF_LABEL: Record<"confirmed" | "checked" | "tried", string> = { confirmed: "✓ CONFIRMED", checked: "✓ CHECKED", tried: "NOT VERIFIED" };
const KIND_LABEL: Record<MiloActivity["kind"], string> = {
  calendar: "Calendar",
  email_draft: "Email draft",
  email_sent: "Email sent",
  doc: "Docs",
  memory: "Memory",
  job: "Job",
  app: "Apps",
  web: "Web",
  classes: "Classes",
};
const KIND_COLOR: Partial<Record<MiloActivity["kind"], string>> = { doc: "#8FA3E8", calendar: "#7CC7A8", classes: "#F5B544", email_draft: "#D59AB8", email_sent: "#D59AB8", web: "#C4B5FD", job: "#C4B5FD" };

function DidPage({
  acts,
  now,
  filter,
  setFilter,
  sel,
  setSel,
  outfit,
}: {
  acts: MiloActivity[];
  now: number;
  filter: "all" | "undo" | MiloActivity["kind"];
  setFilter: (f: "all" | "undo" | MiloActivity["kind"]) => void;
  sel: string | null;
  setSel: (id: string | null) => void;
  outfit: FrogOutfit;
}) {
  const kinds = Array.from(new Set(acts.map((a) => a.kind)));
  const shown = acts.filter((a) => (filter === "all" ? true : filter === "undo" ? a.canUndo : a.kind === filter));
  const today = new Date(new Date(now).toDateString()).getTime();
  const dayLabel = (t: number) => {
    const d = Math.floor((today - new Date(new Date(t).toDateString()).getTime()) / DAY);
    return d <= 0 ? "TODAY" : d === 1 ? "YESTERDAY" : new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }).toUpperCase();
  };
  const groups: { label: string; items: MiloActivity[] }[] = [];
  for (const a of shown) {
    const l = dayLabel(a.at);
    const g = groups[groups.length - 1];
    if (g && g.label === l) g.items.push(a);
    else groups.push({ label: l, items: [a] });
  }
  const week = acts.filter((a) => now - a.at < 7 * DAY);
  const pick = acts.find((a) => a.id === sel) ?? shown[0] ?? null;
  const chip = (id: typeof filter, label: string, n: number) => (
    <button key={id} className={`hb-chip ${filter === id ? "on" : ""}`} aria-pressed={filter === id} onClick={() => setFilter(id)}>
      {label}
      <em>{n}</em>
    </button>
  );
  return (
    <div className="hb-did hb-rise">
      <div className="hb-didmain">
        <div className="hb-hello">
          <div className="hb-hellome">
            <MiloFrog size={84} mood="write" outfit={outfit} />
            <div>
              <h1>What Milo did</h1>
              <p>Everything I touched, where, and how to take it back. No secrets.</p>
            </div>
          </div>
          <div className="hb-stats">
            <div>
              <b>{week.length}</b>
              <span>THIS WEEK</span>
            </div>
            <div>
              <b>{acts.filter((a) => a.canUndo).length}</b>
              <span>CAN UNDO NOW</span>
            </div>
            <div>
              <b>{acts.filter((a) => a.undone).length}</b>
              <span>YOU UNDID</span>
            </div>
          </div>
        </div>
        <div className="hb-chips" role="group" aria-label="Filter">
          {chip("all", "All", acts.length)}
          {chip("undo", "Can undo", acts.filter((a) => a.canUndo).length)}
          {kinds.map((k) => chip(k, KIND_LABEL[k], acts.filter((a) => a.kind === k).length))}
        </div>
        {groups.map((g) => (
          <section className="hb-card hb-didgroup" key={g.label} aria-label={g.label}>
            <div className="hb-cardhead">
              <span className="hb-kicker">{g.label}</span>
              <span className="hb-muted">
                {g.items.length} action{g.items.length > 1 ? "s" : ""}
              </span>
            </div>
            {g.items.map((a) => (
              <div key={a.id} className={`hb-didrow ${a.undone ? "undone" : ""} ${pick?.id === a.id ? "sel" : ""}`}>
                <span className="hb-didtime">{new Date(a.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
                <span className="hb-didkind" style={{ color: KIND_COLOR[a.kind] ?? "#A1A1AA" }} aria-hidden="true">
                  {KIND_LABEL[a.kind].slice(0, 3).toUpperCase()}
                </span>
                <button className="hb-didtitle" onClick={() => setSel(a.id)}>
                  <b>{a.title}</b>
                  {a.detail && <em>{a.detail}</em>}
                </button>
                <span className={`hb-didstatus ${a.undone ? "" : (a.proof?.level ?? "ok")}`} title={a.proof?.how}>
                  {a.undone ? (a.undoNote ? "PART UNDONE" : "UNDONE") : PROOF_LABEL[a.proof?.level ?? "confirmed"]}
                </span>
                {a.canUndo ? (
                  <button className="hb-mini" onClick={() => (setSel(a.id), void M.activity.undo(a.id).catch(() => {}))}>
                    Undo
                  </button>
                ) : (
                  <span className="hb-didfinal">{a.undone ? "" : "Final"}</span>
                )}
              </div>
            ))}
          </section>
        ))}
        {!shown.length && (
          <section className="hb-state">
            <MiloFrog size={64} mood="idle" outfit={outfit} />
            <div>
              <b>{acts.length ? "Nothing matches that filter." : "Nothing yet."}</b>
              <span>Everything I do for you shows up here, with Undo wherever it's possible.</span>
            </div>
          </section>
        )}
      </div>

      {pick && (
        <aside className="hb-diddetail" aria-label="Details">
          <span className="hb-kicker">DETAILS</span>
          <div className="hb-muted">
            {KIND_LABEL[pick.kind]} · {new Date(pick.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}
          </div>
          <h2>{pick.title}</h2>
          {pick.detail && <p>{pick.detail}</p>}
          {pick.link && (
            <button className="hb-ghost hb-sm" onClick={() => M.openUrl(pick.link!)}>
              Open where it happened
            </button>
          )}
          {pick.proof && (
            <div className={`hb-proofbox ${pick.proof.level}`}>
              <span className="hb-kicker">{pick.proof.level === "tried" ? "NOT VERIFIED" : "HOW I KNOW IT WORKED"}</span>
              <p>{pick.proof.how}</p>
            </div>
          )}
          {pick.source && (
            <div className="hb-proofbox src">
              <span className="hb-kicker">SOURCE</span>
              {pick.source.url ? (
                <button className="hb-link" onClick={() => M.openUrl(pick.source!.url!)}>
                  {pick.source.label}
                </button>
              ) : (
                <p>{pick.source.label}</p>
              )}
            </div>
          )}
          <div className="hb-undobox">
            <span className="hb-kicker hb-purple">WHAT UNDO DOES</span>
            <p>
              {pick.undone
                ? pick.undoNote ?? "Already undone."
                : pick.canUndo
                  ? `Reverses this in ${KIND_LABEL[pick.kind]}. Nothing else changes.`
                  : pick.noUndo || "This one can't be taken back, which is why I ask before doing things like it."}
            </p>
            {pick.undoError && <p className="hb-err">Last undo didn't work: {pick.undoError}</p>}
          </div>
          {pick.canUndo && (
            <button className="hb-ghost" onClick={() => void M.activity.undo(pick.id)}>
              Undo this
            </button>
          )}
        </aside>
      )}
    </div>
  );
}

function ActList({ acts, title, onAll }: { acts: MiloActivity[]; title: string; onAll?: () => void }) {
  return (
    <section className="hb-card" aria-label="What Milo did">
      <div className="hb-cardhead">
        <span className="hb-kicker">{title}</span>
        {onAll && (
          <button className="hb-link" onClick={onAll}>
            See all
          </button>
        )}
      </div>
      {acts.map((a) => (
        <div key={a.id} className={`hb-act ${a.undone ? "undone" : ""}`}>
          <div className="hb-thumb" aria-hidden="true">
            <i style={{ background: a.kind === "doc" ? "#8B5CF6" : a.kind === "calendar" ? "#D8B27A" : a.kind === "classes" ? "#7CC7A8" : "#8FA3E8" }} />
            <i />
            <i />
          </div>
          <div className="hb-acttext">
            <b>{a.title}</b>
            <em>
              {new Date(a.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}
              {a.undone ? ` · ${a.undoNote ?? "undone"}` : ""}
            </em>
          </div>
          {a.link && !a.undone && (
            <button className="hb-mini" onClick={() => M.openUrl(a.link!)}>
              Open
            </button>
          )}
          {a.canUndo && (
            <button className="hb-mini" onClick={() => void M.activity.undo(a.id)}>
              Undo
            </button>
          )}
        </div>
      ))}
      {!acts.length && <p className="hb-empty">Nothing yet. Everything Milo does for you shows up here, with Undo.</p>}
    </section>
  );
}

/** The checkup: what's broken and a one-tap fix for each. `all` shows the full list (Settings). */
function Checkup({ items, all, busy, onFix, onRun }: { items: MiloCheckItem[] | null; all?: boolean; busy: boolean; onFix: (i: MiloCheckItem) => void; onRun: () => void }) {
  const bad = (items ?? []).filter((i) => i.ok === false);
  const shown = all ? items ?? [] : bad;
  if (!all && !bad.length) return null;
  return (
    <section className={`hb-card hb-checkup ${bad.length ? "bad" : ""}`} aria-label="Checkup">
      <div className="hb-cardhead">
        <span className="hb-kicker">{all ? "CHECKUP" : `CHECKUP · ${bad.length} THING${bad.length > 1 ? "S" : ""} NEED${bad.length > 1 ? "" : "S"} YOU`}</span>
        <button className="hb-link" disabled={busy} onClick={onRun}>
          {busy ? "Checking…" : "Check again"}
        </button>
      </div>
      {!items && <p className="hb-muted">Checking everything Milo needs…</p>}
      {shown.map((i) => (
        <div className="hb-set" key={i.id}>
          <div>
            <b>
              <span className={`hb-ck ${i.ok === true ? "ok" : i.ok === false ? "bad" : "off"}`} aria-hidden="true">
                {i.ok === true ? "✓" : i.ok === false ? "!" : "–"}
              </span>
              {i.label}
            </b>
            <span>{i.detail}</span>
          </div>
          {i.fix && i.ok !== true && (
            <button className={i.ok === false ? "hb-primary hb-sm" : "hb-ghost hb-sm"} onClick={() => onFix(i)}>
              {i.fix.label}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

const RULE_LABEL: Record<MiloRuleLevel, string> = { none: "No AI", study: "AI for studying only", credit: "AI allowed with credit", allowed: "AI allowed", unclear: "Unclear" };
const RULE_DOES: Record<MiloRuleLevel, string> = {
  none: "Milo only plans your time and reminds you what's due in this class.",
  study: "Milo explains, quizzes and makes flashcards, but won't write, fill in or check graded work here.",
  credit: "Milo does everything. Remember to note that you used AI.",
  allowed: "Milo does everything here.",
  unclear: "Milo treats it as studying only until you change it. Worth asking your professor.",
};
/** Optional, off by default: "Follow my syllabus AI rules" for this class. */
function RulesCard({ cls }: { cls: Klass }) {
  const [rules, setRules] = useState<MiloRules>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void M.rules.get().then(setRules).catch(() => {});
  }, []);
  const r = rules[cls.id];
  const run = async (on: boolean, fromScreen = false) => {
    setBusy(true);
    const res = await M.rules.set({ classId: cls.id, course: cls.name, on, portal: localStorage.getItem("milo.portal") || "", fromScreen }).catch(() => null);
    setBusy(false);
    if (res?.rules) setRules(res.rules);
  };
  const toggle = () => run(!r);
  const notFound = !!r && !r.quote;
  return (
    <section className="hb-card" aria-label="Syllabus AI rules">
      <div className="hb-set">
        <div>
          <b>Follow my syllabus AI rules</b>
          <span>{busy ? "Reading your syllabus… (a few seconds)" : r ? (r.quote ? RULE_DOES[r.level] : "On, but I still need the syllabus. See below.") : "Off. Turn this on and Milo reads this class's syllabus and follows its AI policy."}</span>
        </div>
        <button role="switch" aria-checked={!!r} aria-label="Follow my syllabus AI rules" disabled={busy} className={`hb-switch ${r ? "on" : ""}`} onClick={() => void toggle()}>
          <i aria-hidden="true" />
        </button>
      </div>
      {r && !busy && (
        <div className="hb-rule">
          <div className="hb-rulerow">
            <span className={`hb-rulebadge ${r.level}`}>AI: {RULE_LABEL[r.level]}</span>
            <select aria-label="Change the level" value={r.level} onChange={(e) => void M.rules.level(cls.id, e.target.value as MiloRuleLevel).then(setRules)}>
              {(Object.keys(RULE_LABEL) as MiloRuleLevel[]).map((l) => (
                <option key={l} value={l}>
                  {RULE_LABEL[l]}
                </option>
              ))}
            </select>
          </div>
          {r.quote ? (
            <>
              <blockquote>“{r.quote}”</blockquote>
              <p className="hb-muted">From: {r.source}</p>
            </>
          ) : (
            <div className="hb-rulemiss">
              <b>{/No syllabus found/.test(r.source) ? "I couldn't find this class's syllabus in D2L." : "I couldn't find an AI policy in this syllabus."}</b>
              <span>Last resort: open the syllabus and scroll to the part about AI, then tap “Read it from my screen.” Until then I treat this class as studying only.</span>
              <div className="hb-row">
                <button className="hb-ghost hb-sm" disabled={busy} onClick={() => void run(true)}>
                  Search D2L again
                </button>
                <button className="hb-primary hb-sm" disabled={busy} onClick={() => void run(true, true)}>
                  Read it from my screen
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Tap an assignment, then pick how: Milo helps, does it, or teaches it first. */
function StartChoice({ item, onPick }: { item: { title: string; course: string; due: string; kind?: string }; onPick: (kind: "together" | "do" | "teach", item: { title: string; course: string; due: string; kind?: string }) => void }) {
  const go = (kind: "together" | "do" | "teach") => onPick(kind, item);
  if (onlyTeach(item))
    return (
      <div className="hb-choice" role="group" aria-label={`Get ready for ${item.title}`}>
        <button className="hb-primary" onClick={() => go("teach")}>Get me ready for it</button>
        <button className="hb-ghost" onClick={() => go("do")}>Do it for me</button>
      </div>
    );
  return (
    <div className="hb-choice" role="group" aria-label={`Start ${item.title}`}>
      <button className="hb-primary" onClick={() => go("together")}>Help me do it</button>
      <button className="hb-ghost" onClick={() => go("do")}>Do it for me</button>
      <button className="hb-ghost" onClick={() => go("teach")}>Teach me first</button>
    </div>
  );
}

/** `checking`: how many of this class's items D2L was still reading when the list answered (never "Nothing due"). */
function ClassPage({ cls, grade, due, checking = 0, chats, onAsk, onChat }: { cls: Klass; grade: number | null; due: Due[]; checking?: number; chats: Chat[]; onAsk: (t: string) => void; onChat: (id: string) => void }) {
  const [pick, setPick] = useState<number | null>(null);
  const [notes, setNotes] = useState<{ id: string; title: string; updated: number }[]>([]);
  const [sets, setSets] = useState<{ id: string; title: string; data: unknown }[]>([]);
  useEffect(() => {
    void M.kit.notes().then((n) => setNotes(n.filter((x) => x.course === cls.name || x.course.startsWith(`${cls.name} `) || cls.name.startsWith(`${x.course} `)).slice(0, 6)));
    void M.lib.list({ classId: cls.id, app: "study" }).then((l) => setSets(l.slice(0, 6) as { id: string; title: string; data: unknown }[]));
  }, [cls.id, cls.name]);
  const cards = (d: unknown) => ((d as { items?: unknown[] })?.items?.length ?? 0);
  const dueCard = (
        <section className="hb-card">
          <div className="hb-cardhead">
            <span className="hb-kicker">DUE</span>
            <span className="hb-muted">{due.length}</span>
          </div>
          {due.slice(0, 6).map((d, i) => (
            <div key={i}>
              <button className="hb-due" aria-expanded={pick === i} onClick={() => setPick((p) => (p === i ? null : i))}>
                <span className="hb-when">{whenShort(d.due_iso)}</span>
                <i style={{ background: cls.color }} aria-hidden="true" />
                <span className="hb-duetext">
                  <b>{d.title}</b>
                  <em>{d.due}</em>
                </span>
                <span />
              </button>
              {pick === i && <StartChoice item={{ title: d.title, course: d.course, due: d.due, kind: d.kind }} onPick={(kind, item) => (setPick(null), M.home.action({ kind, item }))} />}
            </div>
          ))}
          {!due.length && <p className="hb-empty">{checking > 0 ? "Still checking D2L…" : "Nothing due right now."}</p>}
        </section>
  );
  return (
    <div className="hb-page hb-rise">
      <div className="hb-hello">
        <div>
          <div className="hb-code">
            <i style={{ background: cls.color }} aria-hidden="true" />
            {cls.code || "CLASS"}
          </div>
          <h1>{cls.name}</h1>
        </div>
        <div className="hb-stats">
          <div>
            <b>
              {grade == null ? "" : grade.toFixed(1)}
              {grade != null && <small>%</small>}
            </b>
            <span>{grade == null ? "NO GRADE YET" : "CURRENT GRADE"}</span>
          </div>
          <div>
            <button className="hb-ghost" onClick={() => onAsk(`What do I need on the final in ${cls.name} for an A?`)}>
              What do I need on the final?
            </button>
          </div>
        </div>
      </div>
      <RulesCard cls={cls} />
      <div className="hb-grid2">
        {dueCard}
        <section className="hb-card">
          <div className="hb-cardhead">
            <span className="hb-kicker">LECTURE NOTES</span>
            <span className="hb-muted">{notes.length}</span>
          </div>
          {notes.map((n) => (
            <button key={n.id} className="hb-due" onClick={() => onAsk(`Quiz me on my notes: ${n.title}`)}>
              <span className="hb-when">{new Date(n.updated).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase()}</span>
              <i style={{ background: cls.color }} aria-hidden="true" />
              <span className="hb-duetext">
                <b>{n.title}</b>
                <em>click to get quizzed on it</em>
              </span>
              <span />
            </button>
          ))}
          {!notes.length && <p className="hb-empty">Say “listen to my {cls.name.split(" ")[0]} lecture” in class and notes show up here.</p>}
        </section>
        <section className="hb-card">
          <div className="hb-cardhead">
            <span className="hb-kicker">FLASHCARDS</span>
            <span className="hb-muted">{sets.length} sets</span>
          </div>
          {sets.map((s) => (
            <button key={s.id} className="hb-due" onClick={() => onAsk(`Quiz me on ${s.title.replace(/^Lesson: /, "")}`)}>
              <span className="hb-when">SET</span>
              <i style={{ background: cls.color }} aria-hidden="true" />
              <span className="hb-duetext">
                <b>{s.title}</b>
                <em>{cards(s.data)} cards. Click to get quizzed</em>
              </span>
              <span />
            </button>
          ))}
          {!sets.length && <p className="hb-empty">Flashcards from lectures and study sessions land here.</p>}
        </section>
        <section className="hb-card">
          <div className="hb-cardhead">
            <span className="hb-kicker">CHATS</span>
            <span className="hb-muted">{chats.length}</span>
          </div>
          {chats.slice(0, 6).map((c) => (
            <button key={c.id} className="hb-due" onClick={() => onChat(c.id)}>
              <span className="hb-when">{new Date(c.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }).toUpperCase()}</span>
              <i style={{ background: cls.color }} aria-hidden="true" />
              <span className="hb-duetext">
                <b>{c.title}</b>
                <em>{c.messages.length} messages</em>
              </span>
              <span />
            </button>
          ))}
          {!chats.length && <p className="hb-empty">Ask about this class below.</p>}
        </section>
      </div>
    </div>
  );
}

function CommandBar({ items, onClose, onAsk }: { items: { group: string; label: string; hint: string; run: () => void }[]; onClose: () => void; onAsk: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const shown = items.filter((i) => !q || i.label.toLowerCase().includes(q.toLowerCase())).slice(0, 12);
  const run = (i: number) => {
    const it = shown[i];
    if (it) {
      onClose();
      it.run();
    } else if (q.trim()) onAsk(q);
  };
  let last = "";
  return (
    <div className="hb-scrim" onMouseDown={onClose}>
      <div className="hb-cmd" role="dialog" aria-label="Command bar" onMouseDown={(e) => e.stopPropagation()}>
        <div className="hb-cmdin">
          <Ico d={I.search} size={17} />
          <label htmlFor="hb-cmdq" className="hb-sr">
            Search or tell Milo what to do
          </label>
          <input
            id="hb-cmdq"
            autoFocus
            value={q}
            placeholder="Search chats and classes, or tell Milo what to do…"
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, shown.length - 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
              else if (e.key === "Enter") run(shown.length ? sel : -1);
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="hb-cmdlist">
          {shown.map((it, i) => {
            const head = it.group !== last ? it.group : null;
            last = it.group;
            return (
              <div key={`${it.group}${it.label}${i}`}>
                {head && <div className="hb-label">{head}</div>}
                <button className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => run(i)}>
                  <span>{it.label}</span>
                  <kbd>{it.hint}</kbd>
                </button>
              </div>
            );
          })}
          {!shown.length && q.trim() && (
            <button className="on" onClick={() => run(-1)}>
              <span>Ask Milo: “{q}”</span>
              <kbd>↵</kbd>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
