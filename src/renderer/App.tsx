import { useCallback, useEffect, useRef, useState } from "react";
import Milo, { Character, CHARACTERS, Mood } from "./Milo";
import { lookRow, setLive as setNewMiloLive, useNewLook } from "./newmilo/live";
import { stitchCount } from "./newmilo/moments";
import { divePlan, diveBoxAt, moveTime, type DivePlan } from "./newmilo/dive";
import Notebook, { NotebookHandle } from "./Notebook";
import { Ears, EarState } from "./ears";
import { cardStep, chimeAllowed, mayConfirm, MISS_HINT, MissHint, showLiveWords, WakeFlow, type RouteHint } from "./listenFlow";
import { solvedKey, solvedLines, solvedTitle } from "./solvedWork";
import { roomTalk, controlWords, expectMsFor, followOpen, followUntilFor, handsFreeWanted, HANDS_FREE_IDLE_MS, migrateHandsFree, shouldAutoPause, type Control } from "./micPolicy";
import { runTool, type RunCtx, type ToolHost } from "./runTool";
import { namesProblem, splitPasted, WRITING_WORK, WRITING_VERB, Intent, canReplay, isBareGo, isFinishPaper, isReaction, parse, soundsUnfinished, stripGo, stripWake, FILL_IN, SHOW_ONLY, talkSpeedAsked, wholeRepeat } from "./commands";
import { BoxHint, Bubble, Confetti, Highlight, PartStrip } from "./Effects";
import { LiveLesson, livePlan, locateLine, OPENING_WAIT_MS } from "../main/lessonParts";
import { LessonKeeper, samePart, sameProblemAgain } from "../main/lessonKeeper";
import { afterCheck, afterQuestion, answerWait, BARGE_HINT, decideLesson, decideOnMac, DO_NEEDS_NAME, finishEvent, isDoIt, isResume, isStop, isThinkingTalk, MISSED, NO_OFFER, NO_SKIPS, NO_TURN, NO_WAIT, NOTHING_TO_RESUME, onlySkips, otherProblem, resumeSpot, skipChain, turnPending, walkOffer, walkReply, yesNoCheck, yourTurn, type AnswerWait, type LessonDo, type SkipChain, type TurnState, type WaitEvent, type WalkOffer } from "../main/lessonDecider";
import { affirmsHisQuestion, isEcho, isEchoOfAny, lessonLineEcho } from "./echo";
import { FeedFollower, feedDelay } from "./feedFollow";
import { startScreenFeed, type ScreenFeed } from "./screenFeed";
import { BoxFollower, PAGE_CHANGED_LINE, placed, scrollBackLine, scrollToPartLine, seen, type FollowView } from "./boxFollow";
import { Stopwatch } from "../main/latency";
import { earlyLookOk, localRoute, likelyScreen } from "./localRoute";
import type { AevosPlace } from "../main/aevosPlaces";
import { aboutAevos, aevosLocal, answerGo, classesFor, goFrom, joined, NOT_MINE, onlyWaits, resolveGo, type AevosGo, type AevosTo, type GoClass } from "./aevosGo";
import type { PastChat } from "./home/base/chats";
import { asksWhatHeDoes, CAN_DO, guideFor, guideSays } from "../main/aevosGuide";
import { firstSentence, mayInterject, ProgressWatch, progressText, spokenPart } from "./progressLine";
import { acceptRefine, adoptLessonParts, bindArrowKeys, commandCtx, commandNav, controlLine, fillAloud, hasParts, helpOpening, isMulti, lessonRoute, modeIsClear, OpeningAsk, partIndex, partLabel, PartSession, planLesson, previousExplanation, replanAfterRetry, RetryCount, sayLine, spliceRetry, wantedPart, WHICH_PROBLEM, WORKED_EXAMPLE_OFFER, type Nav } from "../main/lessonParts";
import * as tts from "./voice";
import { speedLine, stepSpeed } from "../main/talkSpeed";
import ResearchPanel, { PanelSize } from "./ResearchPanel";
import KitHost, { type KitHandle } from "./kit/KitHost";
import KitRing, { bubbleNearRing, ringLayout } from "./kit/KitRing";
import type { KitApp } from "./kit/types";
import { AnswerTags, SweepHUD, SweepState, SweepSummary, WorkCard } from "./Sweep";
import { boxNow, type TagView } from "./tagWatch";
import { cardPlaces, clearPlace, withTag } from "./tagPlace";
import { setSounds, sfx, soundsOn } from "./sfx";
import ToolPanel, { SavedTool, loadTools, saveTools } from "./ToolPanel";
import QuizPanel, { QuizHandle } from "./QuizPanel";
import { BriefCard, BriefLoader, BriefState, SignInPanel } from "./Brief";
import { keepsChanges, parseAnswer, parseGoogle, parseGoogleMulti, parseRemember, spokenEmail, yesTo } from "./decide";
import { fastDecide, ignoreAsBackground, parseExam, parseFinalWeight, parseForecast, parseGradeNow, parseScore, parseSyllabus, parseHomework, parsePlanVoice, parseRadar, stripFiller, firstOffer, parseOfferAnswer, type DecideState } from "./decide";
import { alertBatch, alertLine, askOutcome, cardBadges, CLOSES, dedupe, DONE_TRUSTED_MS, doneNow, dueLine, feedOnly, isEvent, listDue, morningBrief, emptyRadar, markWarned, mergeScan, ON_CALENDAR, pendingAlerts, radarAsk, shown, uncheckedIn, unsureIn, upcoming, whenText, withMine, withoutSource, type Covers, type Radar, type RadarAskHandle, type RadarItem, type ScanItem, type Warn } from "./radar";
import RadarCard, { type RadarView } from "./RadarCard";
import type { PhoneSaid } from "../main/phoneLink";
import { FromPhone } from "./home/base/PhoneCard";
import { fitBubble, rectOf, type Rect } from "./bubbleFit";
import { chatRect, chatTuckedLine, chatWouldTuck, placeCard, placeChat, placeSidePanel, styleOf as panelStyleOf } from "./panelLayout";
import { backNudge, weekNudge, type Nudge } from "./nudges";
import { checkupLine, EXTENSION_OLD, type CheckItem } from "../main/checkup";
import { asksSyllabus } from "../main/lms/compute";
import { draftLine } from "./draftLine";
import { COULD_NOT } from "../main/noAnswer";
import { sweepCore, sweepSummary, wantedRange, type SweepOutcome } from "../main/sweepCore";
import { readThrough } from "../main/readThrough";
import { answerList, firstOnly, WAITING, walkPages, type Answer, type Listed } from "../main/homeworkRun";
import { andSay, FREE, FROM_MEMORY } from "../main/monthWords";
import { followsUpDraft } from "../main/classResolve";
import { onlyTeach, theirTest } from "./home/base/data";
import { asksToTake, THEIR_TEST } from "../main/theirTest";
import { IS_IT_REAL, testReply, testWord, YOUR_WORD } from "../main/testWord";
import { askLine, askOrder, askQuestion } from "./askKind";
import { askedDays } from "./dueWindow";
import { CLEAR_AREA, isSure, LOCKIN_START, PICK_AREA, pickSpoken } from "./exact";
import AreaPicker, { AreaFlash } from "./AreaPicker";
import { aboutSection, onScreen, parseStudyNav, sayHeading, sectionAsk, sectionRef, type StudyThread } from "./studyNav";
import { inOrder, namedOne, paceFrom, problemSet, QUEUE_LINES, queueVoice, spoken as spokenLabel, wantsAll, type Problem } from "./problemQueue";
import { ClassesCard, DiscussionCard, EditsCard, QuestionsCard, SourcesCard, WorkPanel, type Work } from "./WritingCards";
import { PaperPanel, type PaperState } from "./PaperPanel";
import FirstRun, { type FirstRunChoice } from "./FirstRun";
import { setupDone } from "./firstRunCore";
import ActivityPanel from "./ActivityPanel";
import FeedbackPanel from "./FeedbackPanel";
import WrongReportPanel, { type WrongExchange } from "./WrongReportPanel";
import { exchangeToReport, noteAsk, noteReply, wrongPhrase, type Turn } from "../main/wrongReport";
import JobCard from "./JobCard";
import { parseProfileFact, profileLabel } from "../main/profileFacts";
import { detectLms, LMS, parseIcs } from "../main/school";
import GamePlanCard, { findPlan, loadPlans, nextStep, planKey, savePlan, syncPlans, type SavedPlan } from "./GamePlan";
import AccountChip from "./Account";
import LockIn, { type LockInHandle } from "./LockIn";
import { parseLockIn } from "../main/focusRules";
import { lectureCommand, minutesText } from "../main/lectureNotes";
import { LectureRecorder } from "./lectureRecorder";
import { plan as quickPlan } from "../main/quick";
import { stripMath } from "./MathText";
import MiloCard, { type CardAt } from "./MiloCard";
import BlockIcon from "./blockmilo/BlockIcon";
import { useBaseSaid } from "./home/base/useBase";
import { findingOf } from "../main/findings";
import { linkable } from "../main/report";
import { asksForRest, FROM_ELSEWHERE, talkBefore } from "../main/limitWords";
import { anotherOne, answerTo, asksIt, changesFile, changesIt, fileAsk, namedIn, stopsIt, undoesIt, whatFor, type FileAsk, type Wait } from "./makeAsk";
import { forScreen, makes, readAt, saveInClass, takeLanding, type At, type Landing, type ScreenAsk } from "./landing";
import { changeAsk, textOf, type Made } from "./home/base/madeList";
import { keepAsNote, madeToNote } from "./home/base/Made";
import { classIn, elsewhere } from "./home/base/chats";
import { wantsClassGuide } from "../main/classGuide";
import { bubbleOnScreen, drawnOnScreen, NOT_HOME, readWhere, screenNeeds, spotFor, type HomeWhere } from "./oneMilo";

type Msg = { role: "user" | "assistant"; content: string; at?: number; feature?: string }; // at/feature: for "Milo got this wrong"
type Pos = { x: number; y: number };

/** How long he keeps looking like he is listening after a probable "Milo" if no wake follows (the check takes ~2.3 s). */
const MAYBE_HOLD_MS = 3500;
/** Shown under him while a probable "Milo" is checked on this Mac: he hears you, the words come once it's confirmed. */
const HEARING_DOTS = "…";
const MILO_W = 120;
const MILO_H = 140;
const WALK_SPEED = 220; // px/s when strolling
const MARGIN = 16;
const NB_W = 380;

/** A named spot on screen for Milo ("bottom-left", "top-right", "center"...). */
function spot(where: string): Pos {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const L = 24;
  const R = W - MILO_W - 24;
  const T = 40;
  const B = H - MILO_H - 8;
  const CX = Math.round((W - MILO_W) / 2);
  const CY = Math.round((H - MILO_H) / 2);
  const map: Record<string, Pos> = {
    "top-left": { x: L, y: T }, "top-right": { x: R, y: T }, "bottom-left": { x: L, y: B }, "bottom-right": { x: R, y: B },
    left: { x: L, y: CY }, right: { x: R, y: CY }, top: { x: CX, y: T }, bottom: { x: CX, y: B }, center: { x: CX, y: CY },
  };
  return map[where] ?? map["bottom-right"];
}
/** Where Milo lives when he's not busy. You can move it ("Milo, move to the bottom left"). */
const homeSpot = () => {
  try {
    return localStorage.getItem("milo.home") || "bottom-right";
  } catch {
    return "bottom-right";
  }
};
const home = (): Pos => spot(homeSpot());
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Keep spoken wrap-ups short: first sentence only, and never a paragraph. */
function shortLine(t: string) {
  const all = (t || "").replace(/\s+/g, " ").trim();
  // First sentence, plus the next one if the first is just "Done." / "All set."
  const first = all.match(/^.{0,14}?[.!?]\s+.*?[.!?](?=\s|$)/)?.[0] ?? all.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? all;
  return first.length > 140 ? first.slice(0, 137).replace(/[ ,;:]+\S*$/, "") + "…" : first;
}
/** Timing marks for each request (src/main/latency.ts): labels and milliseconds only, never words. */
const sw = new Stopwatch((mark, d) => window.milo?.log("lat", mark, d));
/** Black-box log (what Milo decided and why). Lands in ~/Milo Logs on the Mac. */
const bb = (ev: string, data: Record<string, unknown> = {}) => {
  if (ev === "route_instant") sw.mark("route_done", { how: "local", kind: String(data.kind ?? "") });
  window.milo.log("app", ev, data);
};
/** How soon the live screen feed is looked at again: nothing moving / it just moved / the problem is not on screen. */
const FEED_IDLE_MS = 100;
/** The feed rests after this long with nothing said (screenshots carry on; it starts again when he speaks). */
const FEED_QUIET_MS = 120_000;
/** A lesson move ("next", "go back", "part C") must have him talking within this long, or it is picked up again. */
const LESSON_SILENT_MS = 2500;
/** The deadline radar's page-reading scan (an AI vision read of the D2L page, only when D2L's own data fails) runs at
 *  most this often, whether or not it works. */
const PAGE_READ_EVERY_MS = 3 * 3600e3;
/** The fast look taught the lesson itself (look() has nothing left to do). */
const LIVE_DONE = Symbol("live_done");
/** The bare ask's question, said at once (the problem's number follows when the box lands). */
const TEACH_OR_DO = "Want me to teach it, or do it and show my work?";
/** His line when a line with no name asks him to fill in the whole sheet (W2 round 9): a sweep types answers, so it
 *  runs only from a sure line (typed, a click, push-to-talk or "Milo, ..."). */
const SWEEP_NEEDS_NAME = "To have me do the whole sheet, say “Milo” first, or type it.";
/** His line when a spoken go reaches a card that changed since the student started speaking (W2 round 12): the OK
 *  approves nothing, and the student is told so (never a go dropped with nothing said). */
const CARD_CHANGED = "The card changed. Click Go or say “Milo, go” again.";
/** His line while he waits on the answer to his check question, when a line with no name asks for something that
 *  would go on the "Got it" card (W2 round 12): nothing is made, added or sent; the student is told how. */
const WAIT_NEEDS_NAME = "I'm waiting on your answer. To have me do something else, say “Milo” or press the mic.";
const CANT_SAVE = "I can't save the recording. Your disk may be full.";
/** His line when the grader says a spoken line while he waits was not an answer (W2 round 17: never silence). The
 *  wait stays on. (A typed one gets afterCheck's NOT_HEARD_ANSWER.) */
const WAIT_NOT_ANSWER = "That didn't sound like an answer. What did you get?";
/** At most one WAIT_NEEDS_NAME per this long (W2 round 13: a noisy room hears it at most twice a minute). */
const WAIT_NUDGE_EVERY_MS = 30_000;
/** His line to a bare go (by name or push-to-talk) with no card while he waits (W2 round 14): nothing is replayed. */
const WAIT_GO_NO_CARD = "I'm waiting on your answer. Tell me what you got.";
/** How a card is approved, said when an OK can't approve it (W2 round 14 / 15: a bare yes to a card that is not sure
 *  while he waits, or a go that may not confirm it). One line for both places. */
const CARD_GO_HOW = "Click Go, or say “Milo, go”.";
/** A bare yes / ok: while he waits, never the go of a card that is not sure (W2 round 14: only a go word or a click). */
const BARE_OK = /^(?:yes|yeah|yep|yup|yes please|sure|ok|okay|alright|all right)[.!]*$/i;
/** A spoken OK to the "Got it" card ("copy that" only with a card up: with none it is the copy command). */
const CARD_GO = /^(yes|yeah|yep|do it|send it|run it|start|okay|ok|copy that)\b[.!]*$/i;
/** A bare yes or no: an answer only to a yes / no check question (W2 round 13). */
const BARE_YES_NO = /^(?:yes|yeah|yep|yup|yes please|sure|no|nope|nah)[.!]*$/i;
/** The "Got it" card: its width, the least height it is given (its label, a line of its text and the Go row), and how
 *  much of its text its place is worked out from (past that, the text scrolls inside a card of the same size). */
const CARD_W = 270;
const CARD_MIN_H = 130;
const CARD_MEASURE = 300;
const CARD_LINE = 40;
type LookResultR = Awaited<ReturnType<Window["milo"]["look"]>>;

/** A chat answer arriving a piece at a time: first = its first complete sentence (his voice starts on it). */
type ChatStream = { id: string; first: Promise<string | null>; done: Promise<{ ok: boolean; text: string; anew?: true }> };
let chatN = 0;
const chatPieces = new Map<string, (piece: string) => void>();
let chatHooked = false;
function startChatStream(history: { role: "user" | "assistant"; content: string }[], remember: boolean, page = false): ChatStream {
  if (!chatHooked && typeof window.milo?.onAskChunk === "function") {
    chatHooked = true;
    window.milo.onAskChunk((c) => chatPieces.get(c.id)?.(c.text));
  }
  const id = `c${++chatN}`;
  let text = "";
  let firstOut = false;
  let gotFirst: (s: string | null) => void = () => {};
  const first = new Promise<string | null>((r) => (gotFirst = r));
  chatPieces.set(id, (piece) => {
    text += piece;
    if (firstOut) return;
    const f = firstSentence(text);
    if (f) {
      firstOut = true;
      gotFirst(f);
    }
  });
  const done = window.milo
    .askStream(id, history, remember, page)
    .catch((): Awaited<ChatStream["done"]> => ({ ok: false, text: "" }))
    .then((r) => {
      chatPieces.delete(id);
      if (!firstOut) {
        firstOut = true;
        gotFirst(r.ok ? firstSentence(r.text, true) : null);
      }
      return r;
    });
  return { id, first, done };
}
/** Does this sound like a quick question for chat (worth starting the answer while the card counts down)? */
const QUICK_Q = /^(?:what|who|whom|whose|why|how|when|where|which|is|are|was|were|can|could|does|do|did|should|would|will|tell me|explain|define|give me)\b|\?$/i;
/** Is this transcript just Milo's own line coming back through the mic? */
// Guess what the student wants from what they typed.
function detectMode(text: string, fallback: MiloMode): MiloMode {
  const t = text.toLowerCase();
  if (/(do it|for me|just (give|tell)|the answer|solve it|finish it)/.test(t)) return "do";
  if (/(hint|stuck|nudge|help me)/.test(t)) return "help";
  if (/(teach|explain|how do|walk me|show me how)/.test(t)) return "teach";
  return fallback;
}
const wantsScreen = (text: string) =>
  /\b(this|screen|on here|look at|this question|this problem|number \d+|question \d+|#\d+)\b/i.test(text);

type LookOk = Extract<Awaited<ReturnType<typeof window.milo.look>>, { ok: true }>;

/** "slow down" / "talk faster": one step, saved, and the lines already made are made again at the new speed.
 *  Returns what he says about it. */
let speedChain: Promise<unknown> = Promise.resolve();
function setTalkSpeed(dir: -1 | 0 | 1): Promise<string> {
  // (one at a time: two quick "slower"s are two steps)
  const p = speedChain.then(() => stepTalkSpeed(dir));
  speedChain = p.catch(() => {});
  return p;
}
async function stepTalkSpeed(dir: -1 | 0 | 1): Promise<string> {
  let from = 1;
  try { from = Number((await window.milo.prefs.get())?.talkSpeed) || 1; } catch {}
  const to = stepSpeed(from, dir);
  if (to !== from) {
    try { await window.milo.prefs.set({ talkSpeed: to }); } catch {}
    tts.clearVoiceCache();
  }
  return speedLine(from, to, dir);
}

const SNAP_ASK = "Solve what is in the box I picked, one step at a time, with the answer.";

/** Their past chats in Aevos (HomeApp.tsx keeps them; both windows read the same ones). */
const savedChats = (): PastChat[] => {
  try {
    const l = JSON.parse(localStorage.getItem("milo.home.chats") || "[]");
    return Array.isArray(l) ? l.filter((c) => c && typeof c.title === "string" && Array.isArray(c.messages)) : [];
  } catch {
    return [];
  }
};

/** An answer kept in their notes: got it, then said so once he has finished saying it. */
type KeepAnswer = { got: (text: string) => void; tell: () => Promise<void> };
export default function App() {
  const [pos, setPos] = useState<Pos>(home);
  // a file dropped anywhere else on the see-through window must never replace the window with the file
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);
  // tell main where the frog is, so a file dragged onto him is caught (see milo:frog-rect)
  useEffect(() => {
    window.milo.frogRect({ x: pos.x, y: pos.y, width: MILO_W, height: MILO_H });
  }, [pos.x, pos.y]);
  const [mood, setMood] = useState<Mood>("sitting");
  const [facing, setFacing] = useState<"left" | "right">("left");
  const [speaking, setSpeaking] = useState(false);
  const speakingRef = useRef(false);
  speakingRef.current = speaking;
  const [bubble, setBubble] = useState<string | null>(null);
  // "Handle this": what Milo saw + 2-3 things he can do, as tappable chips by the frog
  const [offer, setOffer] = useState<{ seen: string; options: { label: string; say: string; run?: () => void; plain?: boolean }[] } | null>(null);
  const chipsRef = useRef<typeof offer>(null);
  const lastAsk = useRef("");
  const sweepDoneAt = useRef(0); // when the last worksheet finished (so "you missed 7" goes back over it) // the student's newest request, word for word (the worksheet sweep reads it for "put Jake for the name") // the buttons on screen right now (cleared the instant one is picked)
  useEffect(() => {
    chipsRef.current = offer;
  }, [offer]);
  // click the frog: the quick menu with the three moves
  const [menu, setMenu] = useState(false);
  // Milo speaks first: a heads-up card by the frog ("Thursday's stacked", "While you were in class…")
  const [nudge, setNudge] = useState<Nudge | null>(null);
  // "Check this" (Preflight beta): findings, each labeled Confirmed / Possible / Unknown with its source
  type PF = Extract<Awaited<ReturnType<typeof window.milo.preflight>>, { ok: true }>;
  const [preflight, setPreflight] = useState<PF | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatMore, setChatMore] = useState(false);
  // writing help on their own work: the cards Milo shows after editing, citing, or drafting a discussion post
  const [edits, setEdits] = useState<Extract<MiloEditResult, { ok: true }> | null>(null);
  const [paper, setPaper] = useState<PaperState | null>(null);
  const paperRef = useRef<PaperState | null>(null);
  paperRef.current = paper;
  const [paperOff, setPaperOff] = useState<Set<number>>(new Set());
  const [sources, setSources] = useState<Extract<MiloCiteResult, { ok: true }> | null>(null);
  const onDraftCard = useRef<MiloDraft | null>(null); // the draft as it stands on the card, with what the student typed
  const [discussion, setDiscussion] = useState<Extract<MiloDraftResult, { ok: true }> | null>(null);
  const [classes, setClasses] = useState<Extract<MiloClassesResult, { ok: true }> | null>(null);
  const [asking, setAsking] = useState<{ name: string; spec: MiloSpec; run: number } | null>(null);
  const [assign, setWork] = useState<Work | null>(null);
  const lastItem = useRef<{ title: string; course: string; due: string } | null>(null);
  const lastAnswers = useRef<Record<string, string | string[]>>({});
  useEffect(
    () =>
      window.milo.onAssignProgress((p) => {
        setWork((w) => (w && w.phase === "writing" ? { ...w, text: p.text, parts: p.parts.length ? p.parts : w.parts, url: p.live ?? w.url } : w));
        // watch it write: Milo talks through the big moments (doc open, first sources, first part, checking, formatting)
        if (p.say) void say(p.say).then(() => setBubble(null));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [writingBusy, setWritingBusy] = useState(false);
  const writingOn = useRef(false);
  const droppedPath = useRef<string | null>(null);
  // "Pick an area": the drag box, the request to run after it (if any), and a quick outline of what Milo is looking at
  const [picking, setPicking] = useState<{ then?: string; /** Snap: solve what is in the box right away */ solve?: boolean; /** asked in Home base, which stepped aside for it */ fromHome?: boolean } | null>(null);
  const [areaFlash, setAreaFlash] = useState<{ box: MiloRect; label?: string; id: number } | null>(null);
  const targetOpts = useRef<{ label: string; box: MiloRect }[]>([]); // the chat's settings list (instead of a wall of chips)
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(true);
  const [freeVoice, setFreeVoiceState] = useState(tts.isFreeVoice());
  const setFree = (on: boolean) => {
    tts.setFreeVoice(on);
    setFreeVoiceState(on);
  };
  const [character, setCharacter] = useState<Character>(() => {
    try {
      const c = localStorage.getItem("milo.character");
      return c === "monkey" || c === "frog" ? c : "frog";
    } catch {
      return "frog";
    }
  });
  const [mode, setMode] = useState<MiloMode>("teach");
  const [newLook, setNewLook] = useNewLook(); // Settings: "New Milo look (preview)" (src/renderer/newmilo)

  const [lesson, setLesson] = useState<MiloLesson | null>(null);
  const [lessonMode, setLessonMode] = useState<MiloMode>("teach");
  const [box, setBox] = useState<MiloBox | null>(null);
  const [locked, setLocked] = useState(false);
  const [revealed, setRevealed] = useState(0);
  const [finished, setFinished] = useState(false);
  const [confetti, setConfetti] = useState<{ x: number; y: number; seed: number } | null>(null);
  const [others, setOthers] = useState<MiloOther[]>([]);
  // ---- a problem's parts (A, B, C): the box follows Milo's voice (src/main/lessonParts.ts) ----
  const [plan, setPlan] = useState<MiloPlan | null>(null);
  const [partIdx, setPartIdx] = useState(-1); // the part he is speaking (-1 = not started: the box is on the whole problem)
  const planRef = useRef<MiloPlan | null>(null);
  const partNow = useRef(-1);
  const wholeBox = useRef<MiloBox | null>(null); // the whole problem (the box itself may be on one part)
  const partRun = useRef(0); // bumps to cancel the part being spoken ("next", "go back", a new lesson)
  const partCtl = useRef<{ multi: boolean; waiting: () => boolean; waitingPart: () => number | null; talking: () => boolean; nav: (n: Nav, byHand?: boolean) => void; cancel: () => void; pause: () => void } | null>(null);
  const [boxStale, setBoxStale] = useState(false); // the problem is not on screen: no box rather than a box in the wrong place
  // The box follows the page (a scroll, a dragged window): main finds the problem again on the Mac, no AI.
  const follower = useRef(new BoxFollower());
  const [pageView, setPageView] = useState<FollowView>(follower.current.view);
  const [followOn, setFollowOn] = useState(false); // a lesson's box is up: watch the page
  const [followGen, setFollowGen] = useState(0); // one per lesson: the watcher restarts with each
  const [pageChanged, setPageChanged] = useState(false); // "The page changed. Want me to look again?"
  const problemLabel = useRef("");
  // One lesson per problem (src/main/lessonKeeper.ts): the lines he has worked out for each part of the problem
  // that is up are kept, and a request for one of its parts moves inside the lesson instead of starting a new one.
  const keeper = useRef(new LessonKeeper());
  const lessonText = useRef(""); // the problem's own printed text, as the last look copied it
  const keepKey = () => ({ problem: planRef.current?.problem ?? "", text: lessonText.current });
  const keepNow = () => {
    if (planRef.current && lessonRef.current) keeper.current.save(keepKey(), planRef.current, lessonRef.current.steps, Date.now());
  };
  const staleSet = useRef<(gone: boolean) => void>(() => {});
  const followReset = () => {
    const c = follower.current.cost(Date.now());
    if (c) bb(c[0], c[1]);
    follower.current = new BoxFollower();
    window.milo.regionClear?.(); // (main forgets the last lesson's problem: a new look never follows the old one)
    setFollowGen((g) => g + 1);
    staleSet.current = () => {};
    setPageView(follower.current.view);
    setFollowOn(false);
    setPageChanged(false);
    setBoxStale(false);
  };
  // The box where the problem is now, cut to the part of the problem that can be seen. null = that part is under
  // the browser's toolbar or outside the page's window: no box there, and a line says to scroll to it.
  const shownBox = box ? seen(placed(box, pageView.map), pageView.vis) : null;
  const partUnseen = !!lesson && !!box && followOn && !boxStale && !pageChanged && !shownBox && !pageView.moving;
  const applyFollow = (log: [string, Record<string, unknown>][]) => {
    const v = follower.current.view;
    for (const [ev, d] of log) bb(ev, d);
    staleSet.current(v.gone);
    setBoxStale(v.gone);
    setPageView(v);
  };
  // ---- the live screen feed (Jake's decision, Dec 7): the box follows from live frames, not 0.27 s screenshots.
  // It starts once a screenshot has found the whole problem standing still (so the two agree on where it is), and
  // falls back to screenshots whenever it can't run. On only while a lesson's box is up. Frames never leave this
  // window: read, compared, dropped (src/renderer/feedFollow.ts, screenFeed.ts).
  const feedFol = useRef<FeedFollower | null>(null);
  useEffect(() => {
    if (!followOn) return;
    let off = false;
    let t = 0;
    const f = follower.current;
    let feed: ScreenFeed | null = null;
    let feedMap: { k: number; offX: number; offY: number } | null = null;
    let feedTried = false;
    let noFrame = 0;
    let lastShot: { found: boolean; to: MiloBox | null } | null = null;
    const sameBox = (a: MiloBox | null | undefined, b: MiloBox | null | undefined) => !!a && !!b && a.x === b.x && a.y === b.y;
    feedFol.current = null;
    /** Start following from the feed, at the place a screenshot has just confirmed. */
    const tryFeed = async (rc: { from: MiloBox; to: MiloBox }) => {
      if (!feed) {
        if (feedTried) return;
        feedTried = true;
        const src = await window.milo.feedSource?.().catch(() => null);
        if (!src || off) return;
        feed = await startScreenFeed(src);
        if (off) return void feed?.stop();
        const z = feed?.size();
        if (!feed || !z) return void bb("box_feed", { on: false, why: feed ? "no_frames" : "no_feed" });
        feedMap = { k: z.w / src.ptWidth, offX: src.offX, offY: src.offY };
      }
      if (!feedMap) return;
      const cand = FeedFollower.start(feed, feedMap, rc.from, rc.to);
      if (!cand) return;
      // the page must not have moved while the frame was taken: one more screenshot says the same place
      const again = await window.milo.regionCheck().catch(() => null);
      if (off || follower.current !== f || !again || again.skip || !again.found || again.partial || !sameBox(again.to, rc.to)) return;
      feedFol.current = cand;
      noFrame = 0;
      // small: the quarter-size stream for the quick looks is there (Dec 7: CPU stayed at 17%, unknown whether it was)
      bb("box_feed", { on: true, k: Math.round(feedMap.k * 100) / 100, small: !!feed.peek });
    };
    // The feed (and with it the Mac's recording indicator) is on only while it is needed: not while Milo is
    // paused, not once the lesson has finished, not after two minutes with nothing said. Screenshots carry on.
    let paused = false;
    void window.milo.pause.get().then((p) => void (paused = !!p?.on)).catch(() => {});
    const unpause = window.milo.pause.onChange((p) => void (paused = !!p.on));
    const feedWanted = () => !paused && !finishedRef.current && Date.now() - lastSayAt.current < FEED_QUIET_MS;
    const dropFeed = (why: string) => {
      if (!feed && !feedFol.current) return;
      feedFol.current = null;
      feed?.stop();
      feed = null;
      feedTried = false; // (it may start again when it is wanted again)
      bb("box_feed", { on: false, why });
    };
    let feedMovedAt = Date.now(); // the last time the page was seen to move (or the problem was out of sight)
    const tick = async () => {
      if (!feedWanted()) dropFeed(paused ? "paused" : finishedRef.current ? "lesson_finished" : "quiet");
      const ff = feedFol.current;
      if (ff && feed) {
        const t0 = performance.now();
        const a = feed.ok() ? ff.look() : null;
        if (a) {
          noFrame = 0;
          f.took(performance.now() - t0, a.quick);
          const out = f.on({ ...a, ms: performance.now() - t0 }, Date.now());
          // (what the screenshot path logs from main: where it went, whether only part of it shows, how long the look took)
          if (!a.settled) bb(a.found ? "box_moved" : "box_hidden", { by: "feed", ...(a.found && a.to ? { dy: Math.round(a.to.y - a.from.y), dx: Math.round(a.to.x - a.from.x), partial: a.partial, ...(a.vis ? { seen: Math.round(a.vis.bottom - a.vis.top) } : {}) } : {}), ms: Math.round(performance.now() - t0) });
          applyFollow(out.log);
          if (!a.found || !a.settled) feedMovedAt = Date.now();
          t = window.setTimeout(tick, feedDelay(a, Date.now() - feedMovedAt));
          return;
        }
        if (++noFrame < 20) return void (t = window.setTimeout(tick, 100));
        feedFol.current = null; // no frames for 2 s: back to screenshots
        bb("box_feed", { on: false, why: "frames_stopped" });
      }
      const asked = performance.now();
      const rc = await window.milo.regionCheck().catch(() => null);
      if (off || follower.current !== f) return;
      let next = 600;
      if (rc && !rc.skip) {
        f.took(performance.now() - asked, !!rc.quick);
        const out = f.on(rc, Date.now());
        next = out.next;
        applyFollow(out.log);
        // seen whole, in the same place twice in a row: the feed can take over from here
        if (!feedFol.current && feedWanted() && rc.found && !rc.partial && rc.from && rc.to && lastShot?.found && sameBox(lastShot.to, rc.to)) await tryFeed({ from: rc.from, to: rc.to });
        if (off || follower.current !== f) return;
        lastShot = { found: rc.found, to: rc.to };
        if (feedFol.current) next = FEED_IDLE_MS;
      }
      t = window.setTimeout(tick, next);
    };
    t = window.setTimeout(tick, 120);
    return () => {
      off = true;
      window.clearTimeout(t);
      unpause();
      feedFol.current = null;
      feed?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followOn, followGen]);
  // ---- end of the live screen feed
  // A part is being taught, the problem IS on screen, and there is no box: that must never happen. It goes in the
  // log (npm run presence fails on it).
  useEffect(() => {
    if (lesson && followOn && partIdx >= 0 && !box && !boxStale) bb("box_missing", { part: partLabel(plan, partIdx) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partIdx, !!box, boxStale, followOn, !!lesson]);
  /** One small call finds the problem in a fresh picture. Only on the student's own move (a tap, "next"). */
  const lookAgainRef = useRef<(why: "tap" | "nav") => Promise<void>>(async () => {});
  lookAgainRef.current = async (why) => {
    const f = follower.current;
    bb("box_look_again", { why });
    const r = await window.milo.regionRelocate().catch(() => null);
    if (follower.current !== f || !r) return;
    if (!r.ok) return void bb("box_look_again_result", { ok: false, why: r.why });
    bb("box_look_again_result", { ok: true, changed: !!r.changed });
    if (r.changed) return void setPageChanged(true); // a different layout: the parts' boxes can't be trusted
    feedFol.current = null; // (the picture it was following is replaced: screenshots confirm the new place first)
    if (r.from && r.to) applyFollow(f.relocated(r.from, r.to, Date.now(), r.vis ?? null));
  };
  /** What a spoken line means to the lesson that is up. Nothing at all when no lesson is up. */
  const lessonSays = (text: string) => lessonRoute(text, { lesson: !!lessonRef.current && !!partCtl.current, multi: !!partCtl.current?.multi, waiting: !!partCtl.current?.waiting() });
  const retries = useRef(new RetryCount());
  const lessonKey = useRef(0); // one per problem looked at (a retry of the same problem keeps it)
  const opening = useRef(new OpeningAsk()); // "Want me to teach it, or do it and show my work?"
  const workedAsk = useRef<{ at: number } | null>(null); // "Want me to show it with a fully worked example?"

  // ears
  const [earState, setEarState] = useState<EarState | "thinking">("off");
  const [handsFree, setHandsFree] = useState(false);
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState<string | null>(null);
  // What you said shows above Milo until he answers. Some commands (like "close that") finish without a
  // reply, so never let it linger: it fades on its own after a few seconds.
  useEffect(() => {
    if (!heard) return;
    const t = setTimeout(() => setHeard((h) => (h === heard ? null : h)), 6000);
    return () => clearTimeout(t);
  }, [heard]);
  const [pause, setPause] = useState(0); // "sending…" bar while you finish talking
  const [working, setWorking] = useState(false); // Milo is using the computer
  // Lecture listener: in class, Milo records quietly and makes notes after.
  const inClassRef = useRef(false);
  const homeQuietUntil = useRef(0); // typed in Home base: answer there, quietly
  // With Aevos he is silent until they ask him something: what he starts by himself (good morning, a heads-up) is shown, never
  // said. They may be in a library. No clock ends it: only they do, by typing, talking or pressing something of his.
  const unasked = useRef(true);
  const fromHome = useRef(false);
  const newBaseRef = useRef(false);
  // Moving around in Aevos (aevosGo.ts): their classes there, the place he is on his way to, and his question about it
  const aevosClasses = useRef<GoClass[]>([]);
  const aevosTrip = useRef<{ id: number; base: boolean; to: AevosTo; words: string[]; asks: string[]; more: boolean; line: string; done: () => void; late: number } | null>(null);
  const aevosWent = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const aevosRun = useRef(0);
  const homeFront = useRef(false); // Aevos is the window in front
  const aevosAsk = useRef<{ go: AevosGo; at: number; words: string[]; asks: string[]; one: (() => void) | null } | null>(null);
  const guideOpen = useRef<{ place: AevosPlace; at: number } | null>(null); // "Want me to open it?"
  const aevosLast = useRef<{ go: AevosGo; at: number } | null>(null); // where the last line was going: speech comes in pieces
  const homeOpen = useRef(false); // Home base is open and can be seen
  // ---- where things land (landing.ts): where they are in Aevos, and the last thing he made for them there
  const homeAt = useRef<At | null>(null);
  const lastMade = useRef<(Made & { at: number }) | null>(null);
  const carry = useRef<(Landing & { at: number }) | null>(null); // "... and save it to my notes", for what is being made now
  /** When his last whole answer came, and when the screen they have open was opened: "save it" means the newest. */
  const lastAnswerAt = useRef(0), screenSince = useRef(0), stoppedScreen = useRef(false);
  const screenJob = useRef<{ id: number; spoken: boolean; late: number } | null>(null);
  const makeRun = useRef(0);
  const aboutFileRef = useRef<(text: string) => boolean>(() => false);
  const fileWait = useRef<Wait | null>(null); // "what are the slides about?" was his question
  const [lecture, setLecture] = useState<{ id: string; course: string; startedAt: number } | null>(null);
  const [lectureLevel, setLectureLevel] = useState(0);
  const [lectureWarn, setLectureWarn] = useState<string | null>(null);
  // safe default: before the first recording in a class, ask if recording is allowed there
  const [lecAsk, setLecAsk] = useState<{ said: string; course: string; classId: string | null } | null>(null);
  const recRef = useRef<LectureRecorder | null>(null);
  const lectureClassAsk = useRef<{ id: string; at: number } | null>(null); // "Which class was that?"
  const earsBeforeClass = useRef<"always" | "off" | "once">("off");
  const [hearingDots, setHearingDots] = useState(false);
  const maybeAt = useRef(0); // a probable "Milo" is being checked (he looks like he's listening meanwhile)
  const lastWakeAt = useRef(0);
  const [live, setLive] = useState<string | null>(null); // your words as you say them (smart ears)
  const [liveFinal, setLiveFinal] = useState(false); // ...and once Flux has the whole line: solid, not faded
  const [chromeOn, setChromeOn] = useState<boolean | "old">(false); // Milo's Chrome extension is connected ("old": it is too old to)
  const workingRef = useRef(false);
  workingRef.current = working;
  const [researchQ, setResearchQ] = useState<{ q: string; id: number } | null>(null);
  const [rpSize, setRpSize] = useState<PanelSize>("compact");
  const kitRef = useRef<KitHandle>(null);
  const [kitApp, setKitApp] = useState<KitApp | null>(null); // which of Milo's own apps is open
  const [ringOpen, setRingOpen] = useState(false); // "what can you do?" ring around Milo
  const [sweep, setSweep] = useState<SweepState | null>(null);
  const [tagsUp, setTagsUp] = useState<Map<string, MiloBox>>(new Map()); // the answer tags that are beside their question right now, and where
  const [cardAt, setCardAt] = useState<MiloBox | null>(null); // where the card with the answers is
  const [panelAt, setPanelAt] = useState<CardAt | null>(null); // where his own panel is, while it is open: a file can be dropped on it
  const watchAt = panelAt ?? cardAt;
  // (main watches the mouse over it as over the frog: the page behind him tells the window of the mouse only now and then)
  useEffect(() => window.milo.frogRect({ x: posRef.current.x, y: posRef.current.y, width: MILO_W, height: MILO_H }, watchAt), [watchAt]);
  const tagView = useRef<TagView | null>(null); // where the questions of the tags are on the screen; null = not known
  const [sounds, setSoundsState] = useState(soundsOn());
  const [tool, setTool] = useState<{ request: string; id: number; existing?: SavedTool | null } | null>(null);
  const [tools, setTools] = useState<SavedTool[]>(loadTools);
  const [watching, setWatching] = useState(false);
  // Lock-in mode (focus sessions)
  const lockRef = useRef<LockInHandle>(null);
  const [lockOn, setLockOn] = useState(false);
  const [quiz, setQuiz] = useState<{ id: number; topic: string; questions: QuizQ[]; focus: string } | null>(null);
  const quizRef = useRef<QuizHandle>(null);
  const [brief, setBrief] = useState<BriefState | null>(null);
  const [activityOpen, setActivityOpen] = useState(false); // "What Milo did"
  // The first-minute offer: "Want to start on X? Together, or I can do it myself." (full = both; do_only = after a plan is up)
  const offerRef = useRef<{ item: { title: string; course: string; due: string }; at: number; mode: "full" | "do_only" } | null>(null);
  const firstBrief = useRef(false); // the brief right after setup ends with the offer
  const [feedback, setFeedback] = useState<string | null>(null); // the feedback panel (null = closed), with any words they already said
  const [wrong, setWrong] = useState<{ exchange: WrongExchange | null; correction?: string; list?: boolean } | null>(null); // "Milo got this wrong"
  const [briefRun, setBriefRun] = useState(0); // bump to (re)load the portal
  const [signIn, setSignIn] = useState(false);
  const [schoolPage, setSchoolPage] = useState(""); // the same page, asked for by Aevos in a student's first minutes
  // First run: Milo sets himself up with the student (name, account, classes, permissions, D2L).
  const [setup, setSetup] = useState(() => !setupDone());
  // The school's calendar feed (.ics): deadlines from ANY LMS, no AI, instant.
  const [feed, setFeed] = useState(() => {
    try {
      return localStorage.getItem("milo.feed") || "";
    } catch {
      return "";
    }
  });
  const [portal, setPortal] = useState(() => {
    try {
      return localStorage.getItem("milo.portal") || "";
    } catch {
      return "";
    }
  });
  const [flag, setFlag] = useState<{ box: MiloBox; hint: string } | null>(null); // mistake Milo spotted
  const [name, setNameState] = useState(() => {
    try {
      return localStorage.getItem("milo.name") || "";
    } catch {
      return "";
    }
  });
  const sweepStop = useRef(false);
  const sweepLive = useRef(false); // a worksheet run goes on right now
  const sweepRun = useRef(0); // one per worksheet run: a run that was closed or replaced shows and does nothing more

  const posRef = useRef(pos);
  const animRef = useRef<number | null>(null);
  const runId = useRef(0); // bumps to cancel an in-flight lesson
  const lastRequest = useRef("");
  const ears = useRef<Ears | null>(null);
  /** Self-test: feed a sentence in exactly as if the ears just heard it (see src/main/selftest.ts). */
  const heardRef = useRef<((t: string, ptt: boolean) => void) | null>(null);
  const testDeaf = useRef(false); // during the self-test the real mic is ignored completely
  if (!ears.current) ears.current = new Ears();
  const notebookRef = useRef<NotebookHandle>(null);
  const lessonRef = useRef<MiloLesson | null>(null);
  const lessonModeRef = useRef<MiloMode>("teach");
  const boxRef = useRef<MiloBox | null>(null);
  const finishedRef = useRef(false);
  /** His check question is waiting on the student's answer (lessonDecider.answerWait; W2 round 3). Driven ONLY by the
   *  lesson's own events: armed by the lesson's finish() or skip ahead (teach / help with a check question), one more
   *  spoken try after a wrong grade, ended by a right grade, a second wrong one, giving up, a lesson move or a new
   *  lesson. Never by a line he says. */
  const awaitingRef = useRef<AnswerWait>(NO_WAIT);
  const awaitNote = (ev: WaitEvent) => void (awaitingRef.current = answerWait(awaitingRef.current, ev));
  /** The lesson that is up, its mode and its wrap-up, for skip ahead. The finish event is worked out from it at
   *  finish / skip ahead time (lessonDecider.finishEvent, W2 round 4): the fast look fills check_question late, on
   *  this same lesson object, so it is never saved when the lesson starts. */
  const finishCtx = useRef<{ lesson: MiloLesson | null; mode: MiloMode; outro?: string }>({ lesson: null, mode: "teach" });
  /** "Your turn" (lessonDecider.yourTurn, W2 round 5): said once when the lesson is finished AND its check question is
   *  known, whichever comes first (the fast look can fill check_question only after finish() ran). A move or a new
   *  lesson in between cancels it. */
  const turnRef = useRef<TurnState>(NO_TURN);
  /** The event yourTurn gives for the wait (and the walk-through offer, which a finish closes). */
  const turnWait = (w: WaitEvent | null) => {
    if (!w) return;
    awaitNote(w);
    walkRef.current = walkOffer(walkRef.current, w);
  };
  /** The skips ahead in a row: the runs they ended and the run the last one started. The fast look's merge still
   *  fills in the check question and the answer of the lesson that is up when every run change since its look was a
   *  skip ahead (W2 round 5; round 6: two skips in a row, lessonDecider.skipChain). */
  const skipFrom = useRef<SkipChain>(NO_SKIPS);
  /** (for the log: did the lesson have a check question at that moment) */
  const checkKnown = (fe: WaitEvent) => fe.kind === "finish" && fe.check;
  const skippedOnly = (id: number) => onlySkips(skipFrom.current, id, runId.current);
  /** "Want me to walk through it?" after a second wrong answer: a short spoken yes gets a new explanation. Any lesson
   *  move closes it (lessonDecider.walkOffer). */
  const walkRef = useRef<WalkOffer>(NO_OFFER);
  const lastSaid = useRef("");
  const lastSayAt = useRef(Date.now());
  const saidCount = useRef(0); // lines he has started saying (a lesson move that says nothing is caught by this)
  // "Milo got this wrong": the last few requests with Milo's answer to each (src/main/wrongReport.ts noteAsk /
  // noteReply), and which feature answered last, so "that's wrong" reports the right exchange
  const turns = useRef<Turn[]>([]);
  const lastFeature = useRef("chat");
  // Never dead air: one short "Reading problem 37" line when a request runs past 1.5 s with nothing said or shown
  // (src/renderer/progressLine.ts). Started when work begins, settled by anything he says or shows.
  const progressSay = useRef<(line: string) => void>(() => {});
  // No timed or unsolicited line while a wake waits for whisper on this Mac (speaking mutes the mic, which refuses
  // that wake and deletes the student's held words), while the go-ahead window waits, or mid-line (mayInterject).
  const canInterject = () => mayInterject({ wakePending: !!ears.current?.wakePending, midLine: !!ears.current?.midLine, goAhead: !!wakeFlow.current?.inLine() });
  const progress = useRef(
    new ProgressWatch({
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (t) => window.clearTimeout(t as number),
      show: (line) => progressSay.current(line),
      hold: () => !canInterject(),
      over: () => window.milo.home.echo("progress", ""),
      skipped: () => bb("progress_line_skipped", { why: "wake_or_talking" }),
    })
  );
  const showing = useRef(false);
  // Something broke behind a request that has had no answer: say so, never leave them watching "Reading the problem".
  // (12 s first: the crash may be about something else, and the answer still on its way)
  useEffect(() => {
    const broke = () => {
      const n = progress.current.unanswered;
      if (n === null) return;
      window.setTimeout(() => {
        if (progress.current.unanswered !== n || showing.current) return; // (answered, or something of his is up and busy)
        bb("request_broke", {});
        endedAtHome("Couldn't finish");
        void say("Something broke on my side. Try that again.").then(() => setBubble(null));
      }, 20e3);
    };
    window.addEventListener("unhandledrejection", broke);
    return () => window.removeEventListener("unhandledrejection", broke);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const messagesRef = useRef<Msg[]>([]);
  const sayTok = useRef(0); // the newest say(): only it may unmute the mic when it ends
  const hushRun = useRef(0); // bumped by any hush() (mute, push-to-talk, closing an app): his voice stays quiet
  const stopRun = useRef(0); // bumped only by an explicit "stop" or a new request: an answer still being written is dropped
  // A chat answer started early (while the card counted down), used if the router agrees it's chat.
  const earlyChat = useRef<{ key: string; history: string; s: ChatStream; at: number } | null>(null);
  const researchStart = useRef<{ q: string; at: number } | null>(null); // so a second half can be added
  const startResearchRef = useRef<(q: string, spoken?: boolean, followUp?: boolean) => void>(() => {});
  const researchThread = useRef<{ q: string; a: string }[]>([]); // earlier questions in this research box
  const researchTop = useRef<string | null>(null); // the page showing in the box
  const [researchTurns, setResearchTurns] = useState<{ q: string; a: string }[]>([]);
  const [rpAnchor, setRpAnchor] = useState<{ x: number; y: number } | null>(null); // box stays put once open
  const followUntil = useRef(0); // hands-free: no need to say "Milo" until this time
  const voiceSession = useRef(false); // the current lesson was started by voice
  const routeRef = useRef<(text: string, spoken?: boolean) => void>(() => {});
  const toolHost = useRef<ToolHost>({}); // (slice B1: what each tool does when a door calls it through runTool)
  // (W2 round 17) "This is his wait answer", decided ONCE in handle on the exact string it hands routeRef, and carried
  // with that line: handle sets waitAnswerLine to the string just before routeRef.current(it); routeRef takes it (only
  // for that same string) and the line goes on its own road, never convo.resolve; waitAnswerCall is set for the one
  // routeNow call that line makes, so routeNow's top check grades it even if the wait has ended since.
  const waitAnswerLine = useRef<string | null>(null);
  const waitAnswerCall = useRef(false);
  const routeCache = useRef(new Map<string, Promise<MiloRoute>>()); // AI routing started early (while the card counts down)
  const routeCtxRef = useRef<() => Record<string, unknown>>(() => ({}));
  const getRoute = (text: string) => {
    const key = text.trim().toLowerCase();
    let p = routeCache.current.get(key);
    if (!p) {
      sw.mark("route_start");
      // The commands students say most route on the Mac in a few ms (src/renderer/localRoute.ts); only when it
      // isn't sure does the AI router decide. Either way the answer is known the moment it is back.
      const ctx = routeCtxRef.current();
      const local = localRoute(text, ctx as Parameters<typeof localRoute>[1]);
      p = local
        ? Promise.resolve({ kind: local.kind, ...(local.where ? { where: local.where } : {}), ...(local.mode ? { mode: local.mode } : {}) } as MiloRoute)
        : window.milo.route(text, ctx).catch(() => ({ kind: "chat", failed: true }) as MiloRoute);
      if (local) {
        bb("route_local", { text, kind: local.kind, why: local.why, ...(local.where ? { where: local.where } : {}), ...(local.mode ? { mode: local.mode } : {}) });
        routeKnown.current.set(key, { kind: local.kind, mode: local.mode }); // (now, not a tick later: the card's pause reads it)
      }
      routeCache.current.set(key, p);
      void p.then((r) => {
        sw.mark("route_done", { how: local ? "local" : "ai", kind: String(r.kind ?? "") });
        const e = earlyChat.current;
        if (e && e.key === stripFiller(text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"')) && r.kind !== "chat") {
          earlyChat.current = null;
          dropEarlyChat(e, "not_chat");
        }
        if (routeCache.current.get(key) === p) routeKnown.current.set(key, r);
      });
      setTimeout(() => routeKnown.current.delete(key), 20000);
      if (routeCache.current.size > 30) routeCache.current.delete(routeCache.current.keys().next().value as string);
      setTimeout(() => routeCache.current.delete(key), 20000); // context changes: don't reuse old decisions
    }
    return p;
  };
  const pendingTask = useRef<string | null>(null);
  const pendingAsked = useRef({ text: "", at: 0 }); // his question about it, and when
  /** His question, while it is fresh: two minutes later "send it" is about something else. */
  const openAsk = () => (pendingTask.current && Date.now() - pendingAsked.current.at < 120e3 ? pendingAsked.current.text || true : false);
  const blockedTask = useRef<{ task: string; at: number } | null>(null); // waiting for the student to sign in
  const resumeDepth = useRef(0);
  const lastCommand = useRef<string | null>(null);
  const lastCommandAt = useRef(0);
  const lastCommandSure = useRef(false); // that command's own trust (W2 round 10: a replay or a join never borrows another line's)
  const wokeAt = useRef(0); // when a bare "Hey Milo" got the chime and "Yeah?"
  // The "Got it" card: what Milo heard, waiting for go / cancel / more.
  const [pending, setPending] = useState<{ text: string; progress: number; unfinished: boolean; secondsLeft?: number; needsOk?: boolean } | null>(null);
  const pendingRef = useRef<{ text: string; started: number; unfinished: boolean; first?: number; smart?: boolean; needsOk?: boolean; sure?: boolean } | null>(null);
  const smartTurn = useRef(false); // the last thing you said was ended by smart ears (Flux), not a pause timer
  const levelRef = useRef(0); // live mic loudness (0..1)
  const lastRun = useRef<{ text: string; at: number; sure: boolean } | null>(null); // the command that just started (and its own trust)
  const runNowSure = useRef(false); // a line's own sure, from setPendingCmd to the run it starts at once (W2 round 10; read once, then false)
  const quietStop = useRef(false); // stopping a task to restart it with more words: don't say "Stopped!"
  const earStateRef = useRef<string>("off"); // last thing you asked for (so a bare "go" can redo it)
  const restoreHandsFree = useRef(false);
  const lastAddressedAt = useRef(Date.now()); // last time someone talked TO Milo (hands-free turns itself off after a while without it)
  // Trust: a line the student SURELY aimed at Milo ("Milo" heard on this Mac, push-to-talk, typed, a click).
  // Only such a line opens a "no need to say Milo" window, and every window ends at most FOLLOW_CHAIN_MS after it,
  // so room talk inside a window can never keep the next one going. Words of other lines are never logged.
  const lastTrustedAt = useRef(0);
  const turnTrusted = useRef(false);
  const trustNow = () => {
    turnTrusted.current = true;
    lastTrustedAt.current = Date.now();
  };
  /** Open (or extend) the follow-up window: only for a trusted line, never past the chain limit. */
  const armFollow = (ms: number) => {
    if (!turnTrusted.current) return;
    followUntil.current = Math.max(followUntil.current, followUntilFor({ now: Date.now(), ms, lastTrustedAt: lastTrustedAt.current }));
  };
  const inFollow = () => followOpen({ now: Date.now(), until: followUntil.current, lastTrustedAt: lastTrustedAt.current });
  const wakeWarned = useRef(false);
  const wakeFlow = useRef<WakeFlow | null>(null); // "Hey Milo": the chime, the listening state, the go-ahead window
  const missHint = useRef(new MissHint()); // 3 missed lines in a row: one small hint
  const goAheadTurn = useRef(false); // this line came in the go-ahead window (no "Milo" in it): it can't start a changing action on its own
  const quietPrefs = useRef<{ quiet?: boolean; quietFrom?: number; quietTo?: number }>({}); // quiet hours (for the chime)
  useEffect(() => {
    const p = window.milo?.prefs;
    if (!p) return;
    void p.get().then((v) => v && (quietPrefs.current = v)).catch(() => {});
    return typeof p.onChange === "function" ? p.onChange((v) => (quietPrefs.current = v)) : undefined;
  }, []);
  const liveShown = useRef(false); // live words are showing for the line being said
  const finalShown = useRef(false); // ...and they just turned solid (the line is done)
  const routeKnown = useRef(new Map<string, RouteHint>()); // the router's answers that are back (for the card's pause)
  const [clipsOffer, setClipsOffer] = useState(0); // old clips and logs on this Mac: offer to delete them, once
  const interrupted = useRef(false); // you talked over Milo / stopped him
  /** The line he was saying when he was talked over (voice or push-to-talk), and when. "slow down" right after says
   *  stops him and waits for "keep going". Cleared by any stop or new run. (Dec 9 review: a stale cut made him restart after "stop".) */
  const cutRef = useRef<{ line: string; at: number } | null>(null);
  const resumeRef = useRef<(() => void) | null>(null); // how to pick up where he left off
  const pauseLessonRef = useRef<() => void>(() => {}); // "stop" inside a lesson (set below; the ears use it)
  const researchSpoken = useRef(false);
  const lastStepSay = useRef("");
  const lastStepPoint = useRef<{ x: number; y: number } | null>(null); // a task waiting on the student's yes/no
  const voiceRef = useRef(voice);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // the Thinking pose (or looking) is on screen: the "think_pose" mark of the request going on
  useEffect(() => {
    if (mood === "thinking" || mood === "looking") sw.mark("think_pose");
  }, [mood]);
  posRef.current = pos;
  messagesRef.current = messages;
  voiceRef.current = voice;
  lessonRef.current = lesson;
  lessonModeRef.current = lessonMode;
  boxRef.current = box;
  finishedRef.current = finished;
  earStateRef.current = earState;

  // Apply the character's colors to the whole UI and tell the brain who Milo is.
  useEffect(() => {
    const c = CHARACTERS[character];
    const root = document.documentElement.style;
    root.setProperty("--accent", c.accent);
    root.setProperty("--accent-soft", c.soft);
    root.setProperty("--accent-deep", c.deep);
    window.milo.setCharacter(c.persona);
    try {
      localStorage.setItem("milo.character", character);
    } catch {
      /* ignore */
    }
  }, [character]);

  // Remember the student's name (and tell the brain).
  useEffect(() => {
    window.milo.setName(name);
    try {
      localStorage.setItem("milo.name", name);
    } catch {
      /* ignore */
    }
  }, [name]);

  // Re-send "clickable" while the mouse moves over a panel (throttled): Milo's hands turn clicks off
  // while he works, and a plain mouseenter never fires again if the cursor never left the panel.
  const lastHover = useRef({ on: false, at: 0 });
  const hover = useCallback((on: boolean) => {
    const now = Date.now();
    if (on && lastHover.current.on && now - lastHover.current.at < 400) return;
    lastHover.current = { on, at: now };
    window.milo.setClickable(on);
  }, []);
  // A card that closes under the mouse never says the mouse left it, and the see-through window went on catching every
  // click on the whole screen until he was passed over (Dec 29). So: with nothing of his under the mouse, clicks go through.
  // (Not while a button is held: a box being dragged or drawn may run off its edge.)
  const mouseAt = useRef<{ x: number; y: number; held: boolean } | null>(null);
  const letGo = useCallback(() => {
    const m = mouseAt.current;
    if (!m || m.held || !lastHover.current.on) return;
    const el = document.elementFromPoint(m.x, m.y);
    if (!el || el === document.documentElement || el === document.body || el.id === "root") hover(false);
  }, [hover]);
  useEffect(() => {
    const on = (e: MouseEvent) => {
      mouseAt.current = { x: e.clientX, y: e.clientY, held: e.type === "mousedown" || (e.type === "mousemove" && e.buttons > 0) };
      if (e.type !== "mousedown") letGo();
    };
    for (const k of ["mousemove", "mousedown", "mouseup"] as const) window.addEventListener(k, on);
    return () => {
      for (const k of ["mousemove", "mousedown", "mouseup"] as const) window.removeEventListener(k, on);
    };
  }, [letGo]);
  useEffect(() => letGo()); // (whatever just closed may have been under a mouse that does not move)

  // ---- movement ---------------------------------------------------------------
  // The new look moves by the Dive (src/renderer/newmilo/dive.ts): the box follows the plan the renderer draws.
  const newLookRef = useRef(false);
  newLookRef.current = newLook;
  const diveRef = useRef<{ plan: DivePlan; t0: number } | null>(null);
  const diveIds = useRef(0);
  const moveTo = useCallback((target: Pos, styleIn: "walk" | "jump" | "zip" = "walk") => {
    // While he's working, he zips (fast and snappy) instead of strolling.
    const style = workingRef.current ? "zip" : styleIn;
    return new Promise<void>((resolve) => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
      const tx = clamp(target.x, MARGIN, window.innerWidth - MILO_W - MARGIN);
      const ty = clamp(target.y, MARGIN, window.innerHeight - MILO_H - 4);
      const start = { ...posRef.current };
      const dist = Math.hypot(tx - start.x, ty - start.y);
      if (dist < 2) return resolve();
      if (newLookRef.current) {
        const t0 = performance.now();
        const prev = diveRef.current;
        const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
        const plan = divePlan(start, { x: tx, y: ty }, { id: ++diveIds.current, reduced, prev: prev ? { plan: prev.plan, elapsed: (t0 - prev.t0) / 1000 } : null });
        diveRef.current = { plan, t0 };
        setNewMiloLive({ dive: diveRef.current });
        setFacing(tx < start.x ? "left" : "right");
        setMood("walking");
        const end = moveTime(plan);
        const step = (now: number) => {
          const el = (now - t0) / 1000;
          const next = diveBoxAt(plan, Math.min(el, end));
          posRef.current = next;
          setPos(next);
          if (el >= end) {
            animRef.current = null;
            setMood("idle"); // the renderer finishes the Dive (the line drains back into his J)
            resolve();
            return;
          }
          animRef.current = requestAnimationFrame(step);
        };
        animRef.current = requestAnimationFrame(step);
        return;
      }

      setFacing(tx < start.x ? "left" : "right");
      setMood(style === "walk" ? "walking" : "jumping");
      const duration =
        style === "zip" ? clamp(dist / 4500, 0.12, 0.26) * 1000 : style === "jump" ? clamp(dist / 2200, 0.25, 0.55) * 1000 : (dist / WALK_SPEED) * 1000;
      const arc = style === "zip" ? Math.min(40, 10 + dist * 0.04) : style === "jump" ? Math.min(160, 50 + dist * 0.18) : 0;
      const t0 = performance.now();

      const step = (now: number) => {
        const k = Math.min(1, (now - t0) / duration);
        const e = style === "zip" ? 1 - Math.pow(1 - k, 3) : style === "jump" ? (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2) : k;
        const next = {
          x: start.x + (tx - start.x) * e,
          y: start.y + (ty - start.y) * e - arc * Math.sin(Math.PI * k),
        };
        posRef.current = next;
        setPos(next);
        if (k >= 1) {
          animRef.current = null;
          if (style === "jump") sfx.hop();
          else if (style === "zip") sfx.tick();
          setMood("idle");
          resolve();
          return;
        }
        animRef.current = requestAnimationFrame(step);
      };
      animRef.current = requestAnimationFrame(step);
    });
  }, []);

  // Another screen or resolution (windowCare.ts sizes this window to it): he is never left off the edge.
  useEffect(() => {
    const fit = () => {
      const p = posRef.current;
      if (clamp(p.x, MARGIN, window.innerWidth - MILO_W - MARGIN) !== p.x || clamp(p.y, MARGIN, window.innerHeight - MILO_H - 4) !== p.y) void moveTo(p, "zip");
    };
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [moveTo]);
  // Wander along the bottom when nothing is going on (never while a card is open: he'd walk under it).
  const cardUp = !!(paper || edits || sources || discussion || classes || asking || assign || quiz || tool);
  showing.current = !!(lesson || busy || working || researchQ || kitApp || cardUp || sweep);
  useEffect(() => {
    if ((menu && newBaseRef.current) || chatOpen || lesson || busy || working || researchQ || kitApp || lockOn || cardUp || sweep) return; // stay put while a box is open or locked in
    if (homeSpot() !== "bottom-right") return; // you put him somewhere: he stays there
    const t = window.setInterval(() => {
      if (animRef.current) return;
      const r = Math.random();
      if (r < 0.45) {
        const h = home();
        moveTo({ x: Math.random() * window.innerWidth, y: h.y }).then(() => setMood(Math.random() < 0.5 ? "sitting" : "idle"));
      } else if (r < 0.65) setMood("sitting");
    }, 7000);
    return () => window.clearInterval(t);
  }, [chatOpen, lesson, busy, working, moveTo, researchQ, kitApp, lockOn, cardUp, !!sweep, menu]);

  // ---- voice ------------------------------------------------------------------
  // aside: not an answer to what the student asked (a heads-up Milo starts, the report card's own lines)
  // progress: the one "Reading problem 37" line (not an answer). full: say all of it (default: a long answer is
  // cut to its first 2 or 3 sentences out loud, about 15 s, and the whole of it stays on screen).
  const lastReply = useRef(""); // his last real answer (short lines like "Saved." are not one): what "save that" keeps
  const sentHome = useRef(""); // the last line Home base got too
  const cardFrom = useRef<Pos | null>(null); // where he stood when his card opened
  const cardDraft = useRef(""); // what is typed in his card, kept if something covers it
  const say = useCallback(async (text: string, opts: { minMs?: number; noBarge?: boolean; loud?: boolean; aside?: boolean; onChunk?: (chunk: number) => void; progress?: boolean; full?: boolean } = {}) => {
    if (!opts.progress) progress.current.answered();
    if (!opts.progress && !opts.aside && text.length > 80) lastReply.current = text;
    if (!opts.progress) turns.current = noteReply(turns.current, text, Date.now(), lastFeature.current, !!opts.aside);
    // Home base sees everything Milo says (it's the same Milo)
    sentHome.current = text;
    try {
      window.milo.home.echo(opts.progress ? "progress" : "said", text);
    } catch {
      /* preload not ready */
    }
    // In class, or answering something typed in Home base: on screen only.
    if ((inClassRef.current && !opts.loud) || (newBaseRef.current && unasked.current) || Date.now() < homeQuietUntil.current) {
      setBubble(text);
      bb("say_quiet", { text: text.slice(0, 80) });
      ears.current?.answerAsked(null); // (L3: a check line shown on screen only opens no answer window, now or later)
      await sleep(Math.max(opts.minMs ?? 1400, text.split(/\s+/).length * 300));
      return;
    }
    setBubble(text);
    setHeard(null);
    if (!opts.progress) lastSaid.current = text; // ("say that again" never repeats "Reading problem 37")
    saidRecent.current = [...saidRecent.current.slice(-4), text]; // (his last five lines, for the echo check)
    const t0 = Date.now();
    const myTok = ++sayTok.current; // (a line cut off by the next one must not unmute the mic while that one plays)
    saidCount.current++;
    lastSayAt.current = Date.now();
    bb("say", { text, voiceOn: voiceRef.current, bargeIn: !opts.noBarge });
    ears.current?.mute(true, !opts.noBarge && !testDeaf.current); // don't let Milo hear himself
    wakeFlow.current?.cancel(); // (he's talking: the go-ahead window doesn't outlive a muted mic)
    try {
      if (!voiceRef.current) {
        setSpeaking(true);
        await sleep(Math.max(opts.minMs ?? 1400, text.split(/\s+/).length * 300));
        return;
      }
      const sp = opts.full || opts.onChunk ? { say: text, cut: false } : spokenPart(text);
      if (sp.cut) {
        // the whole answer stays on screen (the chat), only the start is said
        bb("say_short", { chars: text.length, spoken: sp.say.length });
        setMessages((ms) => (ms.length && ms[ms.length - 1].content === text ? ms : [...ms, { role: "assistant", content: text, at: Date.now(), feature: lastFeature.current }]));
        if (!lessonRef.current) setChatOpen(true); // (in a lesson the notebook has it)
      }
      await tts.play(sp.say, () => {
        setSpeaking(true);
        ears.current?.started();
        if (!opts.progress) sw.mark("first_audio");
      }, opts.onChunk);
    } finally {
      bb("say_done", { ms: Date.now() - t0, text: text.slice(0, 60) });
      if (sayTok.current === myTok) {
        setSpeaking(false);
        setTimeout(() => sayTok.current === myTok && ears.current?.mute(false), 250);
      }
    }
  }, []);

  const hush = () => {
    hushRun.current++; // (a streamed answer waiting for its first sentence sees this and stops)
    tts.stop();
    setSpeaking(false);
  };

  // ---- ears ---------------------------------------------------------------------
  /** Listen for one thing (push-to-talk / follow-up). In hands-free mode, just open a no-wake-word window. */
  const listen = useCallback(async (pushToTalk = false) => {
    if (testDeaf.current) return;
    const e = ears.current!;
    // (W2 round 9: listen() with no `true` is Milo reopening the mic himself, after "Your turn", a graded answer or
    // his give-up line: anyone near the mic may speak then, so what it hears is not push-to-talk trust)
    const auto = !pushToTalk;
    // They typed it: he waits for them to type back. (Dec 26: "send it?" to a typed request opened the mic, and 25 s of the
    // room went to the speech service.) The same after they stopped it.
    if (auto && restoreHandsFree.current) return; // hands-free is on, or coming back by itself: nothing to open
    if (auto && micNotAsked()) return void bb("mic_not_opened", { why: typedAsk.current ? "typed" : "stopped" });
    if (e.mode === "always" && pushToTalk) {
      // Push-to-talk beats hands-free: listen to just you right now, then go back to hands-free.
      restoreHandsFree.current = true;
      await e.setMode("once", { auto: false });
      return;
    }
    if (e.mode === "always") {
      armFollow(12000);
      setEarState("waiting");
      return;
    }
    const ok = await window.milo.micAccess();
    if (!ok) {
      say("I need microphone access. Turn on Terminal in System Settings, Privacy and Security, Microphone.");
      return;
    }
    try {
      await e.setMode("once", { auto });
    } catch {
      say("I couldn't open the microphone.");
    }
  }, [say]);

  // ---- the magic: look at the screen and teach --------------------------------
  const closeLesson = useCallback(() => {
    opening.current.clear();
    runId.current++;
    partRun.current++;
    partCtl.current = null;
    workedAsk.current = null;
    walkRef.current = NO_OFFER;
    awaitingRef.current = NO_WAIT; // (no lesson: nothing is waited on)
    planRef.current = null;
    partNow.current = -1;
    wholeBox.current = null;
    setPlan(null);
    setPartIdx(-1);
    followReset();
    problemQ.current = null;
    setBusy(false); // (a look or an explanation still on its way is dropped, and never clears it)
    hush();
    setLesson(null);
    setBox(null);
    setOthers([]);
    setBubble(null);
    setFinished(false);
    setRevealed(0);
    voiceSession.current = false;
    hover(false);
    moveTo(home(), "jump").then(() => setMood("sitting"));
  }, [hover, moveTo]);

  const workRef = useRef<(task: string, spoken: boolean) => Promise<unknown>>(async () => {}); // (set below)
  const theirsAloneRef = useRef<(line?: string, again?: () => void) => void>(() => {}); // (set below)
  const lookRef = useRef<(m: MiloMode, request: string, focus?: MiloBox | null, byVoice?: boolean, opts?: { preset?: LookOk; all?: boolean; inQueue?: boolean; outro?: string; summary?: boolean; startPart?: number; wantPart?: string; retry?: boolean }) => Promise<void>>(async () => {});
  const areaOn = useRef(false); // an area is picked right now (main clears it when they move to another app)
  useEffect(() => window.milo.onAreaCleared(() => void ((areaOn.current = false), opening.current.clear())), []); // (they moved to another app: his question is over too)
  const look = useCallback(
    async (m: MiloMode, request: string, focus: MiloBox | null = null, byVoice = false, opts: { preset?: LookOk; all?: boolean; inQueue?: boolean; outro?: string; summary?: boolean; startPart?: number; wantPart?: string; retry?: boolean; /** their own box: straight to its answer */ snap?: boolean } = {}) => {
      keepNow(); // (whatever comes next, the lines of the lesson that is up are not lost)
      // A lesson is never replaced by a request for one of its own parts. Dec 7, Jake's Mac: "teach me part A"
      // and "move to part C" each started a new one-part lesson, and "next" / "go back" then had nothing to say.
      if (!opts.preset && !opts.retry && !opts.inQueue && !opts.wantPart && !focus && partCtl.current?.multi && planRef.current && m === lessonModeRef.current) {
        const want = samePart(request, planRef.current);
        const at = want ? planRef.current.parts.findIndex((p) => p.label === want.label) : -1;
        if (want && at >= 0 && (planRef.current.parts[at].steps.length > 0 || keeper.current.has(keepKey(), want.label, Date.now()))) {
          bb("lesson_kept", { part: want.label, only: want.only, lines: planRef.current.parts[at].steps.length });
          return void partCtl.current.nav({ kind: "part", label: want.label, only: want.only });
        }
        // ...nor by asking for the same problem again: the lesson that is up, from the top
        if (!want && sameProblemAgain(request, planRef.current) && planRef.current.parts[0].steps.length > 0) {
          bb("lesson_kept", { part: planRef.current.parts[0].label, again: true });
          return void partCtl.current.nav({ kind: "part", label: planRef.current.parts[0].label, only: false });
        }
      }
      if (!opts.inQueue) problemQ.current = null; // a new ask ends any set in progress
      if (!opts.preset) window.milo?.log("lat", "look_go", {}); // (the lesson's wait is counted from here: before it he may be asking "teach it, or do it?")
      const id = ++runId.current;
      partRun.current++;
      partCtl.current = null;
      followReset();
      workedAsk.current = null;
      opening.current.clear();
      if (!opts.retry) lessonKey.current++;
      awaitingRef.current = NO_WAIT; // (a new look ends the wait in the same tick its plan goes: never "waiting, no plan". W2 round 14)
      planRef.current = null;
      partNow.current = -1;
      setPlan(null);
      setPartIdx(-1);
      lastRequest.current = request;
      voiceSession.current = byVoice;
      hush();
      setChatOpen(false);
      setLesson(null);
      setBox(null);
      setOthers([]);
      setFinished(false);
      setRevealed(0);
      setBusy(true);
      setMood("looking");
      setBubble(m === "do" ? "On it. Let me see…" : "Ooh, let me look…");

      // A plain ask for one problem: the fast look (the box as soon as the problem is found, part A spoken while
      // the rest is written). Sets, picked areas, retries and hovered boxes go the usual way.
      const streamable = !!opts.snap || (!opts.preset && !opts.inQueue && !opts.all && !opts.retry && !focus && !areaOn.current && !wantsAll(request) && !wantedRange(request));
      const r = opts.preset ?? (streamable ? await lookLive(id, m, request, byVoice, !!opts.snap) : await window.milo.look(m, request, focus));
      if (r === LIVE_DONE) return; // the fast look showed and taught it
      if (id !== runId.current) return;
      // A lesson made earlier (one of a set, a retry): main never looked just now, so tell it which problem is up,
      // as the screen shows it at this moment. A local screenshot only.
      if (opts.preset && opts.preset.ok && opts.preset.box) void window.milo.regionSet?.(opts.preset.box, opts.preset.label ?? "", request);
      setBusy(false);
      if (!r.ok && (r as { asked?: boolean }).asked) return void setMood("idle"); // "Which one?" buttons are up
      if (!r.ok && r.theirs) return void ((problemQ.current = null), theirsAloneRef.current(r.text, () => void lookRef.current?.(m, request, focus, byVoice, opts)));

      if (!r.ok) {
        setMood("idle");
        setMessages((msgs) => [...msgs, { role: "assistant", content: r.text }]);
        await say(r.text, { minMs: 4000 });
        if (id === runId.current) setBubble(null);
        if (opts.inQueue && problemQ.current && id === runId.current) void problemsAfter(); // one hiccup doesn't end the set
        return;
      }

      const { lesson: L, box: b } = r;
      const printed = String((L as { problem_text?: string }).problem_text ?? "");
      if (printed.trim()) lessonText.current = printed;
      else if (!opts.preset) lessonText.current = "";
      // Generate all of Milo's lines in parallel right now, so he never pauses between steps.
      if (voiceRef.current) [L.intro, ...L.steps.map((s) => s.say), m === "do" ? L.summary : ""].forEach((t) => t && tts.prefetch(t));
      if (!L.found || !b) {
        setMood("happy");
        // nothing found: never a shrug and never silence. He asks which one, and listens for the answer.
        bb("look_nothing_found", { inQueue: !!opts.inQueue });
        await say(opts.inQueue ? "I couldn't read that one. Moving on." : WHICH_PROBLEM);
        if (id === runId.current) setBubble(null);
        if (opts.inQueue && problemQ.current && id === runId.current) void problemsAfter();
        else if (id === runId.current && (byVoice || ears.current?.mode === "always")) listen();
        return;
      }

      // Several problems in the area they picked: in number order, all at once or one at a time (they choose).
      if (!opts.inQueue) {
        const range = wantedRange(request);
        const all: Problem[] = problemSet([{ label: r.label || L.topic, box: b }, ...(r.others ?? [])], range);
        const many = r.area || opts.all || wantsAll(request) || !!range;
        if (many && all.length >= 2 && (range || !namedOne(request))) {
          setMood("happy");
          const pace = paceFrom(request) ?? (opts.all ? "all" : null);
          bb("problem_set", { n: all.length, first: all[0].label, target: r.label, range, pace, area: !!r.area });
          const set = { list: all, i: 0, nonstop: true, mode: m, byVoice, waiting: false, first: r, area: !!r.area };
          if (pace) return void startProblems(set, pace === "all");
          problemQ.current = { ...set, waiting: true, choosing: true };
          setBox(b);
          setOthers(r.others ?? []);
          setOffer({
            seen: `${all.length} problems in your area`,
            options: [
              { label: "All of them, nonstop", say: "", run: () => void startProblems(set, true) },
              { label: "One at a time", say: "", run: () => void startProblems(set, false) },
            ],
          });
          await say(QUEUE_LINES.ask(all.length));
          if (id === runId.current) setBubble(null);
          if (byVoice || ears.current?.mode === "always") listen();
          return;
        }
      }

      // The problem's parts (A, B, C), kept only when they're really in the problem. Otherwise it is one problem.
      const plan0: MiloPlan = r.plan && r.plan.parts.length ? r.plan : planLesson(L, b);
      const multi = isMulti(plan0);
      const parted = hasParts(plan0); // printed parts with their own regions (even if only one is being taught)
      wholeBox.current = b;

      // 1) Spotlight the problem and fly over to it.
      setBox(b);
      setOthers(r.others ?? []);
      setLocked(false);
      setLessonMode(m);
      const perchFor = (bx: MiloBox) => ({
        x: bx.x + bx.width - MILO_W * 0.55,
        y: bx.y - MILO_H + 22 >= MARGIN ? bx.y - MILO_H + 22 : bx.y + bx.height - 30,
      });
      let perch = perchFor(b);

      // Lock-on runs in the background while Milo flies over and talks.
      // (A problem with parts keeps the whole-problem box until he speaks part A: no lock-on to one line of it.)
      const refined: Promise<MiloBox | null> =
        parted || opts.retry
          ? Promise.resolve(null)
          : window.milo
              .refine(b, L.topic)
              .then((rr) => (rr.ok && acceptRefine(rr.box, b) ? rr.box : null))
              .catch(() => null);

      setBubble(null);
      await moveTo(perch, "jump");
      if (id !== runId.current) return;
      setFacing(b.x + b.width + NB_W + 40 < window.innerWidth ? "right" : "left");

      // 2) Point at it and say the intro.
      setMood("pointing");
      await Promise.all([say(L.intro), refined.then((rb) => {
        if (rb && id === runId.current) {
          setBox(rb);
          setLocked(true);
          sfx.lock();
        }
      })]);
      if (id !== runId.current) return;
      const rb = await Promise.race([refined, sleep(1500).then(() => null)]);
      if (rb) {
        const np = perchFor(rb);
        if (Math.hypot(np.x - perch.x, np.y - perch.y) > 24) {
          perch = np;
          await moveTo(perch, "jump");
          setMood("pointing");
        }
      }
      if (id !== runId.current) return;

      // 3) Open the notebook and go through it part by part. The box moves to a part at the moment his voice
      //    starts that part's first line (the voice engine's chunk-start event), and stays until the next one starts.
      const whole = rb ?? b;
      const plan: MiloPlan = parted ? plan0 : { ...plan0, parts: [{ ...plan0.parts[0], box: whole }] };
      await speakLesson(id, m, request, byVoice, opts, L, plan, whole, perch);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [moveTo, say, listen]
  );
  lookRef.current = look;

  /** Speak a lesson part by part (the notebook, the box that follows his voice, next / back / repeat, the wrap-up).
   *  more: a lesson still being written (the fast look): waits for lines that aren't there yet. */
  const speakLesson = async (
    id: number,
    m: MiloMode,
    request: string,
    byVoice: boolean,
    opts: { inQueue?: boolean; outro?: string; summary?: boolean; startPart?: number; wantPart?: string },
    L: MiloLesson,
    plan: MiloPlan,
    whole: MiloBox,
    perch: Pos,
    more?: (part: number, k: number) => Promise<boolean>
  ) => {
      const multi = isMulti(plan);
      const parted = hasParts(plan);
      wholeBox.current = whole;
      planRef.current = plan;
      setFollowOn(true);
      setPlan(plan);
      lessonClass.current = snapTurn.current && Date.now() - snapTurn.current.at < 90e3 ? snapTurn.current : solvedKey(L) && solvedKey(L) === solvedKey(lessonRef.current) ? lessonClass.current : null;
      snapTurn.current = null;
      setLesson(L);
      awaitNote({ kind: "start" }); // (a new lesson: no answer is waited on yet)
      walkRef.current = walkOffer(walkRef.current, { kind: "start" });
      turnRef.current = yourTurn(turnRef.current, { kind: "start", live: !!more }).state; // (live: its check question may come after finish)
      // (finish() and skip ahead work out the one finish event from the LIVE lesson at that moment: it arms the wait
      // only in teach / help with a check question, never for a whole section's wrap-up)
      finishCtx.current = { lesson: L, mode: m, outro: opts.outro };
      if (sectionRef(L.topic)) softAnchor.current = { topic: L.topic, at: Date.now() }; // "move on" knows where they were
      interrupted.current = false;
      resumeRef.current = null;
      const hearMe = () => {
        if (byVoice || ears.current?.mode === "always") listen();
      };

      // 4) Wrap up (after the last part).
      const finish = async (tok: number) => {
        const mine = () => id === runId.current && tok === partRun.current;
        keepNow();
        setFinished(true);
        // the lesson's own finish: with skip ahead and the fast look's merge, the only places the wait for his check
        // question starts (W2 round 3), from the check question as it is now (W2 round 4). "Your turn" is said once,
        // when the lesson is finished AND the check question is known: the fast look may bring it only after this,
        // and its merge asks yourTurn again (W2 round 5).
        let turn: { say: string | null } = { say: null };
        if (mine()) {
          const o = yourTurn(turnRef.current, { kind: "finish", lesson: L, mode: m, outro: opts.outro, byVoice });
          turnRef.current = o.state;
          turnWait(o.wait);
          turn = o;
          // (whether the check question was known at finish time, and what was said: never the words)
          bb("lesson_turn", { at: "finish", check: checkKnown(finishEvent(L, m, { outro: opts.outro })), asked: !!o.state.asked, pending: turnPending(o.state) });
        }
        if (m === "do") {
          setMood("celebrating");
          setConfetti({ x: perch.x + MILO_W / 2, y: perch.y + 40, seed: Date.now() });
          await say(L.summary || "Done! Check it over and you're good.");
        } else if (opts.outro) {
          // a whole section taught: the takeaways, then what's next by name
          setMood("happy");
          if (opts.summary && L.summary) await say(L.summary);
          if (mine()) await say(opts.outro);
        } else {
          setMood("happy");
          // (L3, Dec 12, Jake: a short answer within 5 s after "Your turn" counts without "Milo": the window opens right
          // before his check line, by voice only, as before the W2 merge)
          if (turn.say && L.check_question && byVoice && /^Your turn/.test(turn.say)) ears.current?.answerAsked({ question: L.check_question, answer: String(L.answer ?? "") });
          if (turn.say) await say(turn.say); // ("Your turn. What do you get?", or "That's the move!" with no check question)
        }
        if (!mine()) return;
        setBubble(null);
        if (opts.inQueue && problemQ.current) return void problemsAfter();
        // (the fast look's whole lesson is still coming: its merge says "Your turn" and opens the mic, W2 round 5)
        if (turnPending(turnRef.current)) return;
        // Keep the conversation going: listen for an answer or a follow-up without needing a key.
        hearMe();
      };
      // A printed part the lesson has no lines for (W2, Dec 12: B went straight into D, and "part C" got "I only see
      // parts A to E"). The lines he worked out before on this problem go back in; else he works the part out from
      // the problem text he already read (doPartFromText: no new picture of the screen). The lines join this lesson
      // in place. false = it could not be done (then the run ends naming the part, never skipping it).
      const fillFailed = new Set<number>();
      const fillPart = async (pi: number): Promise<boolean> => {
        const p = plan.parts[pi];
        if (!p?.label) return false;
        if (p.steps.length) return true;
        const back = keeper.current.fill(keepKey(), plan, L.steps, pi, Date.now());
        if (back) {
          bb("lesson_kept_fill", { part: p.label, lines: back });
          return true;
        }
        if (fillFailed.has(pi) || lessonText.current.trim().length < 20 || id !== runId.current) return false;
        // (never quiet while it is worked out: "Let me work out part C.", the thinking look, and "Still working on it."
        // by 7 s. In a teach or hint lesson the part is filled in that mode: the student still makes the last move.)
        let talking: Promise<unknown> = Promise.resolve(); // (his lines finish before the part's own lines start)
        const r = await fillAloud(
          p.label,
          () =>
            Promise.race([
              window.milo.partDo({ problem: lessonText.current, topic: L.topic ?? "", part: p.label, taught: "", mode: m }).catch(() => ({ ok: false as const, why: "error" })),
              new Promise<{ ok: false; why: string }>((res) => window.setTimeout(() => res({ ok: false, why: "timeout" }), 20_000)),
            ]),
          // (stopped, closed or replaced: nothing more is said, W2 round 3)
          { say: (t) => (talking = Promise.all([talking, say(t)])), mood: (md) => setMood(md as Mood), alive: () => id === runId.current && !halted }
        );
        await talking;
        bb("lesson_part_fill", { part: p.label, ok: r.ok, ...(r.ok ? { steps: r.steps.length } : { why: r.why }) });
        if (id !== runId.current) return false;
        if (p.steps.length) return true; // (filled meanwhile)
        if (!r.ok || !r.steps.length) {
          fillFailed.add(pi);
          return false;
        }
        for (const st of r.steps) {
          p.steps.push(L.steps.length);
          L.steps.push({ say: st.say, write: st.write, part: p.label.toLowerCase() });
        }
        plan.order = plan.parts.flatMap((q) => q.steps);
        return true;
      };
      // The moves live in PartSession (src/main/lessonParts.ts, tested there); this wires it to the screen.
      const heard = () => voiceRef.current && !inClassRef.current && Date.now() >= homeQuietUntil.current;
      staleSet.current = (gone) => void (session.stale = gone); // (the page watcher tells the lesson when the problem is off screen)
      const session = new PartSession(plan, L.steps, whole, m, {
        more,
        fillPart,
        say: (t, onChunk) => sayLine(say, heard(), t, onChunk),
        sleep: (ms) => sleep(ms).then(() => undefined),
        alive: () => id === runId.current,
        interrupted: () => interrupted.current,
        hush,
        flow: () => !!(opts.inQueue && problemQ.current?.nonstop),
        onStep: (i) => {
          stepAt = i;
          setRevealed(showWritten.current === id ? L.steps.length : plan.order.indexOf(i) + 1);
          setMood("writing");
        },
        onPart: (pi, bx) => {
          partNow.current = pi;
          setPartIdx(pi);
          setBox(bx);
          if (parted) bb("lesson_part", { part: plan.parts[pi].label, of: plan.total });
        },
      });
      // Where he is, for "stop" then "keep going" (src/main/lessonDecider.ts resumeSpot): the line he is saying,
      // whether he is in the middle of a part, and whether "stop" was said (then nothing starts him again but them).
      let stepAt = -1;
      let partAt = -1;
      let midPart = false;
      let talking = false;
      let onlyNow = false;
      let halted = false;
      let goSeq = 0;
      /** Speak from a part on. Every "next" / "go back" / "repeat" / arrow key / strip button lands here. */
      const go = async (part: number, only = false, fromStep?: number): Promise<void> => {
        const tok = ++partRun.current;
        const mine = () => id === runId.current && tok === partRun.current;
        awaitNote({ kind: "move" }); // (nav, replay, resume, start over: the check question is no longer waited on)
        turnRef.current = yourTurn(turnRef.current, { kind: "move" }).state; // (...and a late "Your turn" is off)
        walkRef.current = walkOffer(walkRef.current, { kind: "move" }); // (...and "Want me to walk through it?" is over)
        interrupted.current = false;
        cutRef.current = null; // (a new run: an older cut is not this line)
        resumeRef.current = null;
        const seq = ++goSeq;
        midPart = true;
        talking = true;
        onlyNow = only;
        halted = false;
        stepAt = fromStep ?? -1;
        partAt = part;
        const end = await session.go(part, only, fromStep);
        if (seq === goSeq) {
          talking = false;
          if (end.end !== "interrupted" && end.end !== "cancelled") midPart = false; // (cut off mid-part: the place is still that line)
        }
        if (end.end !== "cancelled") sw.mark("done");
        if (end.end === "cancelled" || !mine()) return;
        if (end.end === "interrupted") {
          // You interrupted: remember the spot so "keep going" continues from here.
          const at = end.step;
          resumeRef.current = async () => (at >= 0 ? go(plan.parts.findIndex((p) => p.steps.includes(at)), only, at) : finish(++partRun.current));
          // part of a set: "next" still moves on (a set never just stalls)
          if (opts.inQueue && problemQ.current) problemQ.current.waiting = true;
          return;
        }
        if (end.end === "waiting") {
          // teach: "Ready for part B?" was asked. The box stays on this part until he speaks the next one.
          setMood("happy");
          setBubble(null);
          return hearMe();
        }
        if (end.end === "missing") {
          // a printed part he could not work out from the text: he names it and stays where he is (never a silent
          // skip). A click on Next looks at the page for it (the nav below); "part D" goes on.
          const label = plan.parts[end.part]?.label ?? "";
          const after = plan.parts[end.part + 1]?.label ?? "";
          bb("lesson_part_missing", { part: label, parts: plan.parts.map((p) => `${p.label}:${p.steps.length}`).join(",") });
          setMood("idle");
          await say(`I couldn't work out part ${label} from what I read. Tap Next and I'll look at the page${after ? `, or say part ${after} to go on` : ""}.`);
          if (!mine()) return;
          setBubble(null);
          return hearMe();
        }
        if (only && part < plan.parts.length - 1) {
          // "just part B": that part, then he waits
          setMood("happy");
          setBubble(null);
          return hearMe();
        }
        await finish(tok);
      };
      partCtl.current = {
        multi,
        waiting: () => session.waiting !== null,
        waitingPart: () => session.waiting,
        talking: () => talking,
        cancel: () => {
          talking = false;
          session.cancel();
        },
        // "Stop" (and the pause before a question is answered): he stops where he is and the place is kept, so
        // "keep going" picks up the line he was on. Dec 8 review: stop threw the place away, and "keep going"
        // answered "There's nothing to pick back up". He never starts again by himself (halted).
        pause: () => {
          // (stopped before his first word of the part: the part from its start)
          const spot = resumeSpot(plan, { running: midPart, step: stepAt, waiting: session.waiting }) ?? (midPart && partAt >= 0 ? { part: partAt } : null);
          const only = onlyNow;
          halted = true;
          talking = false;
          partRun.current++;
          session.cancel();
          if (spot) resumeRef.current = async () => go(spot.part, only, spot.fromStep);
        },
        nav: (nav, byHand = false) => {
          halted = false;
          // the problem isn't where the Mac can find it (zoomed, a new layout): their click or key is the OK to look
          // again. NEVER a spoken "next": that can be anyone in the room, and looking again sends a picture.
          if (byHand && follower.current.view.gone) void lookAgainRef.current("nav");
          keepNow();
          const mv = session.move(nav);
          const alive = id === runId.current;
          bb("lesson_nav", { nav: nav.kind, from: session.part, ...("go" in mv ? { to: mv.go } : "edge" in mv ? { edge: mv.edge } : { missing: mv.missing }), ...(alive ? {} : { stale: true }) });
          if ("go" in mv) {
            // A lesson move NEVER ends in silence. Dec 7, Jake's Mac: "next" was heard twice, the move was logged
            // (from A to B), and he said nothing; part B had three lines ready. Whatever the cause, the lesson
            // that is on screen is picked up again from the part they asked for.
            const to = mv.go;
            const only = mv.only;
            const ctl = partCtl.current;
            const state = () => ({ part: plan.parts[to]?.label ?? "", lines: plan.parts[to]?.steps.length ?? 0, steps: L.steps.length, parts: plan.parts.map((p) => p.steps.length).join(",") });
            const again = (why: string) => {
              bb("lesson_recover", { why, ...state() });
              void lookRef.current(m, request, whole, byVoice, { preset: { ok: true, lesson: { ...L, intro: "" }, box: whole, others: [], area: false, label: problemLabel.current, plan } as LookOk, startPart: to });
            };
            if (!alive) return again("stale_run");
            void (async () => {
              // the part has no lines, and none are coming: work it out now (their "next" is the ask), never silence
              if (!(plan.parts[to]?.steps.length ?? 0) && !(more ? await more(to, 0) : false)) {
                if (partCtl.current !== ctl || id !== runId.current) return;
                // ...unless he worked this part out earlier on this same problem: those lines go back in
                const back = keeper.current.fill(keepKey(), plan, L.steps, to, Date.now());
                if (back) bb("lesson_kept_fill", { part: plan.parts[to]?.label ?? "", lines: back });
              }
              // ...else worked out from the problem text he already read (W2: no new picture of the screen, so any
              // line may ask). If that fails, the old way below: a click looks at the page.
              if (!(plan.parts[to]?.steps.length ?? 0) && canDoFromText() && !fillFailed.has(to)) {
                if (partCtl.current !== ctl || id !== runId.current) return;
                await session.fill(to); // (the one fill per part, shared with the run: never a second request, W2 round 3)
                if (partCtl.current !== ctl || id !== runId.current || halted) return; // (closed, replaced or stopped meanwhile)
              }
              if (!(plan.parts[to]?.steps.length ?? 0) && !(more ? await more(to, 0) : false)) {
                if (partCtl.current !== ctl || id !== runId.current) return;
                bb("lesson_recover", { why: "no_lines", byHand, ...state() });
                const label = plan.parts[to]?.label ?? "";
                // Working it out means a new look: a picture of the screen goes to the AI. That happens on the
                // student's own click or key only. A spoken "next" can be anyone in the room: he says what to do.
                if (!byHand) return void (await say(label ? `I haven't worked out part ${label} yet. Tap Next and I will.` : "I haven't worked that part out yet. Tap Next and I will."));
                await say(label ? `Let me work out part ${label}.` : "Let me work that out.");
                if (partCtl.current !== ctl || id !== runId.current) return; // closed, stopped or replaced while he said it
                // (the part is named outright: Dec 7, Jake's video, "Let me work out part B" came back teaching part C)
                return void lookRef.current(m, `${request}. Teach part ${label} of this problem.`, whole, byVoice, { wantPart: label });
              }
              const before = saidCount.current;
              window.setTimeout(() => {
                if (halted) return; // (they said "stop" meanwhile: nothing starts him again but them)
                if (saidCount.current === before && partCtl.current === ctl && id === runId.current && (plan.parts[to]?.steps.length ?? 0) > 0) again("silent");
              }, LESSON_SILENT_MS);
              await go(to, only).catch((e) => {
                bb("lesson_go_error", { message: String((e as Error)?.message ?? e).slice(0, 160), ...state() });
                again("error");
              });
            })();
            return;
          }
          partRun.current++; // stop what he was saying, say why he can't move
          session.cancel();
          hush();
          void say(mv.say).then(() => setBubble(null));
        },
      };
      // Problem order (A, B, C) unless they asked for one part.
      const wp = opts.startPart === undefined && multi ? (opts.wantPart ? { label: opts.wantPart, only: false } : wantedPart(request)) : null;
      const wpAt = wp ? partIndex(plan, wp.label) : -1;
      // They asked for one part by hand and the new lesson still does not have it: say so, never teach another
      // part as if it were the one they asked for.
      if (opts.wantPart && multi && wpAt < 0) {
        bb("lesson_part_missing", { want: opts.wantPart, parts: plan.parts.map((p) => `${p.label}:${p.steps.length}`).join(",") });
        await say(`I couldn't work out part ${opts.wantPart} on its own. Here is what I have.`);
      }
      await go(opts.startPart !== undefined ? Math.min(Math.max(0, opts.startPart), plan.parts.length - 1) : Math.max(0, wpAt), wpAt >= 0 && !!wp?.only);
  };

  /** the class whose page Snap and Solve was pressed on */
  const snapFor = useRef<{ id: string; name: string; at: number } | null>(null);
  const snapTurn = useRef<{ id: string; name: string; at: number } | null>(null); // its box is drawn: the next lesson is that snap
  const lessonClass = useRef<{ id: string; name: string } | null>(null); // the class of the lesson on the card, or none
  /** Snap and Solve: the look whose notebook shows every line as it is written, ahead of his voice */
  const showWritten = useRef(-1);
  /**
   * The fast look (src/main/lookFast.ts). The box goes up the moment the problem is found, with one short line
   * ("Problem 37, three parts."), and he starts part A as soon as its first line is written, while B and C are
   * still being written. The box still moves to a part only when his voice starts it. If anything can't stand
   * (the two calls disagree on the problem, the stream fails), what was shown is dropped and the finished result
   * is shown the usual way. Returns LIVE_DONE when it taught the lesson itself, else the result for look().
   */
  const lookLive = async (id: number, m: MiloMode, request: string, byVoice: boolean, snap = false): Promise<LookResultR | typeof LIVE_DONE> => {
    showWritten.current = snap ? id : -1;
    let live: LiveLesson | null = null;
    let liveL: MiloLesson | null = null;
    let liveText = "";
    let liveBox: MiloBox | null = null;
    let dropped = false;
    let firstStep: () => void = () => {};
    const firstStepP = new Promise<void>((res) => (firstStep = res));
    let shown: Promise<void> | null = null;
    let spoke = false; // he already said something for this look (the "Problem 37." line, or a step)
    const drop = (announce = false) => {
      if (dropped) return;
      dropped = true;
      live?.finish();
      firstStep();
      partRun.current++;
      partCtl.current?.cancel();
      hush();
      if (announce && spoke && id === runId.current) {
        // he was already talking: never 10 to 20 s of silence while the finished lesson comes in
        setPlan(null);
        setLesson(null);
        void say("Let me look again.");
        startProgress(request);
      }
    };
    const present = async (lv: LiveLesson, box: MiloBox) => {
      // 1) the box on the problem, Milo over to it, one short line right away
      wholeBox.current = box;
      setBox(box);
      setFollowOn(true);
      sw.mark("box_shown");
      progress.current.answered();
      setOthers([]);
      setLocked(false);
      setLessonMode(m);
      setBusy(false);
      const perch = { x: box.x + box.width - MILO_W * 0.55, y: box.y - MILO_H + 22 >= MARGIN ? box.y - MILO_H + 22 : box.y + box.height - 30 };
      const line = locateLine(lv.plan);
      const opening = snap ? "Got it." : line;
      if (voiceRef.current) tts.prefetch(opening, true);
      await moveTo(perch, "jump");
      if (id !== runId.current || dropped) return;
      setFacing(box.x + box.width + NB_W + 40 < window.innerWidth ? "right" : "left");
      setMood("pointing");
      spoke = true;
      const said = say(opening).catch(() => {});
      await Promise.all([snap ? null : said, firstStepP]); // (a snap: the first line never waits for his voice)
      if (id !== runId.current || dropped || !lv.steps.length) return;
      // 2) the notebook and the parts, while the rest is still being written
      liveL = { found: true, target: null, topic: liveL?.topic ?? "", intro: line, steps: lv.steps, answer: "", check_question: "", summary: "", ...(liveL ?? {}) } as MiloLesson;
      liveL.steps = lv.steps;
      await speakLesson(id, m, request, byVoice, {}, liveL, lv.plan, box, perch, (p, k) => lv.waitFor(p, k));
    };
    const off = window.milo.onLookProgress((ev) => {
      if ((ev as { run?: number }).run !== undefined && (ev as { run?: number }).run !== id) return; // another look's
      // (after a skip ahead on this lesson, its last lines still come in, so the whole lesson shows; nothing else)
      if (id !== runId.current && !(skippedOnly(id) && (ev.kind === "step" || ev.kind === "steps_done" || ev.kind === "done"))) return;
      if (ev.kind === "captured") sw.mark("capture_done");
      else if (ev.kind === "located" && !live && !dropped) {
        sw.mark("locate_done", { how: ev.from });
        problemLabel.current = String(ev.label ?? "");
        live = new LiveLesson(livePlan(ev.problemText, ev.box, ev.parts, ev.label), ev.box);
        liveText = ev.problemText;
        lessonText.current = String(ev.problemText ?? "");
        liveBox = ev.box;
        bb("look_live", { from: ev.from, parts: live.plan.parts.length, why: live.plan.why });
        shown = present(live, ev.box);
      } else if (ev.kind === "parts" && live && !dropped && liveBox) {
        // the lesson's own parts (written before its lines): each letter gets its box even when the locate call found none
        const was = live.plan.why;
        const took = adoptLessonParts(live.plan, liveBox, liveText, ev.parts, live.steps.length);
        bb("look_live_parts", { offered: ev.parts.length, took, parts: live.plan.parts.length, was });
      } else if (ev.kind === "step" && live && !dropped) {
        live.add(ev.step);
        if (voiceRef.current && id === runId.current) tts.prefetch(ev.step.say);
        if (live.steps.length === 1) {
          sw.mark("first_step_ready");
          firstStep();
        } else if (snap && id === runId.current) setRevealed((n) => (n ? live!.steps.length : n)); // (the notebook is up: the line shows as it is written)
      } else if (ev.kind === "restart") {
        bb("look_live_dropped", { why: ev.why });
        if (snap && ev.why === "several") (drop(), void say("There are a few in here. Let me read them all."), startProgress(request)); // (not his mistake: they boxed more than one, he asks next)
        else if (snap && ev.why === "nothing_there") drop();
        else drop(true);
      } else if (ev.kind === "steps_done") live?.endLines();
      else if (ev.kind === "done") live?.finish();
    });
    let r: LookResultR;
    try {
      r = await window.milo.look(m, request, null, null, { stream: true, run: id, ...(snap ? { snap } : {}) });
    } catch {
      r = { ok: false, text: "I couldn't look at that one. Try again?" };
    } finally {
      off();
    }
    // A skip ahead bumps the run, but the lesson that is up is still this one: its check question and answer are still
    // merged in, or the wait could never start (W2 round 5). Anything else that bumped the run (a new look, a close, a
    // task) cancels: nothing here touches the screen.
    const skipped = skippedOnly(id) && !!liveL && finishCtx.current.lesson === liveL;
    if (id !== runId.current && !skipped) {
      drop();
      return LIVE_DONE;
    }
    const lv = live as LiveLesson | null;
    if (lv && !dropped && r.ok && r.streamed && lv.steps.length) {
      // the whole lesson is in: the notebook's answer, check question, wrap-up and the other problems on the page
      const fin = r.lesson;
      // (should never happen now: the finished lesson has parts but the live one was taught as one box)
      if ((r.plan?.parts.length ?? 0) > 1 && lv.plan.parts.length <= 1) bb("look_live_parts_missed", { final: r.plan?.parts.length ?? 0, why: lv.plan.why });
      lv.finish();
      const cur = liveL as MiloLesson | null;
      const merged: MiloLesson = { ...fin, intro: cur?.intro || fin.intro, steps: lv.steps };
      if (cur) Object.assign(cur, merged);
      else liveL = merged;
      const now = (cur ?? merged) as MiloLesson;
      setOthers(r.others ?? []);
      setLesson((l) => (l ? { ...now, steps: [...lv.steps] } : l));
      if (skipped) setRevealed(lv.steps.length); // (skipped ahead: every line shows, the late ones too)
      // "Your turn": the check question may have come in only now, after finish() ran on the "done" event. yourTurn
      // says it once, whichever came first, and never after a move or for another lesson (W2 round 5).
      if (cur && finishCtx.current.lesson === cur) {
        const o = yourTurn(turnRef.current, { kind: "lesson_in", lesson: cur, mode: m, byVoice });
        turnRef.current = o.state;
        turnWait(o.wait);
        bb("lesson_turn", { at: "merge", check: !!String(cur.check_question ?? "").trim(), said: !!o.say, skipped });
        if (o.say && id === runId.current) {
          setMood("happy");
          // (L3: the late "Your turn" opens the same 5 s answer window, right before the check line, by voice only)
          if (cur.check_question && byVoice && /^Your turn/.test(o.say)) ears.current?.answerAsked({ question: cur.check_question, answer: String(cur.answer ?? "") });
          await say(o.say);
          if (id === runId.current && finishCtx.current.lesson === cur) {
            setBubble(null);
            if (byVoice || ears.current?.mode === "always") listen();
          }
        }
      }
      if (!skipped) await shown;
      return LIVE_DONE;
    }
    if (skipped) {
      drop();
      return LIVE_DONE;
    }
    // nothing live was shown, or it couldn't stand: the finished result, the usual way
    drop(true);
    await (shown as Promise<void> | null)?.catch(() => {});
    if (id !== runId.current) return LIVE_DONE;
    return r;
  };

  // ---- studying a document section by section: "teach me lab 1", "move on", "lab 3", "go back" ----
  const studyRef = useRef<StudyThread | null>(null);
  const softAnchor = useRef<{ topic: string; at: number } | null>(null);
  const studyRun = useRef(0);
  const studyNow = () => (studyRef.current && Date.now() - studyRef.current.at < 45 * 60e3 ? studyRef.current : null);
  /** Find the section in the open document, read all of it, teach it from the page, and know what's next. */
  const studyGo = async (want: { name: string } | { after: string } | { before: string }, text: string) => {
    const th = studyNow();
    const run = ++studyRun.current;
    problemQ.current = null;
    const myRun = ++runId.current;
    hush();
    setLesson(null);
    setBox(null);
    setOthers([]);
    setOffer(null);
    setBusy(true);
    setMood("looking");
    const label = "name" in want ? want.name.replace(/^\w/, (c) => c.toUpperCase()) : "after" in want ? (th?.next ? sayHeading(th.next) : "the next section") : th?.prev ? sayHeading(th.prev) : "the section before";
    bb("study_go", { want, known: th?.headings.length ?? 0 });
    // he already knows what comes next (it was on the page): say it right away, then go get it
    void say("after" in want && th?.next ? `On to ${sayHeading(th.next)}.` : "before" in want && th?.prev ? `Back to ${sayHeading(th.prev)}.` : `Finding ${label}.`).then(() => setBubble((b) => b));
    setBubble(`Reading ${label}…`);
    const r = await window.milo.studySection(want, text, th?.headings ?? []).catch(() => ({ ok: false as const, why: "error", headings: [] as string[] }));
    setBusy(false);
    if (run !== studyRun.current || myRun !== runId.current) return; // stopped, or they asked for something else meanwhile
    if (!r.ok) {
      if (r.why === "stopped") return setBubble(null);
      if (r.why === "theirs") return theirsAlone(IS_IT_REAL, () => void studyGo(want, text));
      setMood("idle");
      bb("study_fail", { why: r.why, want });
      const seen = r.headings.filter((h) => h.trim()).slice(0, 12);
      const msg =
        r.why === "no_sections"
          ? "I don't see sections on this page. Scroll to what you want and say teach me this."
          : r.why === "not_found"
            ? `I couldn't find ${label} in this document.${seen.length ? ` I can see ${seen.length === 1 ? sayHeading(seen[0]) : `${sayHeading(seen[0])} through ${sayHeading(seen[seen.length - 1])}`}.` : ""}`
            : "I couldn't read that part of the page. Try again?";
      await say(msg);
      return setBubble(null);
    }
    studyRef.current = { section: r.section, next: r.next, prev: r.prev, headings: r.headings, notes: r.notes, at: Date.now() };
    setBubble(null);
    const outro = r.next ? `That's ${sayHeading(r.section)}. Say next for ${sayHeading(r.next)}.` : `That's ${sayHeading(r.section)}, the last section.`;
    await lookRef.current("teach", text, null, true, { preset: { ok: true, lesson: r.lesson, box: r.box, others: [], area: false, label: "" }, outro, summary: true });
    if (studyRef.current) studyRef.current.at = Date.now();
  };
  /** Everything that means "study the next part of what's open". True when it handled the request. */
  const studyRoute = (text: string): boolean => {
    const th = studyNow();
    // what they're on: the section just taught, or a screen lesson about a section ("Lab 2 mineral identification")
    const lessonTopic = lessonRef.current?.topic ?? "";
    const lessonAnchor = sectionRef(lessonTopic) && !/^(part|exercise|activity|topic|lesson)\b/.test(sectionRef(lessonTopic)!) ? lessonTopic : null;
    // a screen lesson about a section that's since been closed (they opened Sketch after it) still counts
    const soft = softAnchor.current && Date.now() - softAnchor.current.at < 45 * 60e3 ? softAnchor.current.topic : null;
    const anchor = th?.section ?? lessonAnchor ?? soft;
    const anchorKind = anchor ? (sectionRef(anchor) ?? "").split(" ")[0] || null : null;
    const nav = parseStudyNav(text, anchorKind);
    // "continue" after an interrupted lesson finishes that lesson first
    if (nav?.kind === "next" && resumeRef.current && /^\W*(milo\W*)?(continue|keep going|go on|go ahead)\W*$/i.test(text)) return false;
    // another feature is up (an app, a quiz, a game plan, research, a tool, a paper, a worksheet, a regular
    // lesson): its own "next" / "back" win; only a section named outright still moves the study session
    const otherUp = !!(kitApp || quiz || gp || researchQ || tool || sweep || paperRef.current || (lessonRef.current && (!th || lessonRef.current.topic !== th.section) && !lessonAnchor));
    if (nav && nav.kind !== "go" && (otherUp || !anchor)) return false;
    if (nav && anchor) {
      bb("route_instant", { text, kind: "study_nav", nav, anchor });
      void studyGo(nav.kind === "next" ? { after: anchor } : nav.kind === "prev" ? { before: anchor } : { name: nav.name }, text);
      return true;
    }
    const ask = sectionAsk(text) ?? (nav?.kind === "go" && onScreen(text) ? nav.name : null);
    if (ask && (th || onScreen(text))) {
      bb("route_instant", { text, kind: "study_section", name: ask });
      void studyGo({ name: ask }, text);
      return true;
    }
    return false;
  };

  // ---- a set of problems: number order, nonstop or one at a time ----
  type ProblemRun = { list: Problem[]; i: number; nonstop: boolean; mode: MiloMode; byVoice: boolean; waiting: boolean; choosing?: boolean; first: LookOk | null; area?: boolean };
  const problemQ = useRef<ProblemRun | null>(null);
  /** Work problem i of the set (the first one reuses what Milo already read, if it's the one he picked). */
  const problemsGo = (i: number) => {
    const q = problemQ.current;
    if (!q) return;
    q.i = i;
    q.waiting = false;
    q.choosing = false;
    setOffer(null);
    const p = q.list[i];
    const pre = i === 0 && q.first && (q.first.label || q.first.lesson.topic) === p.label ? q.first : undefined;
    q.first = null;
    bb("problem_go", { n: i + 1, of: q.list.length, label: p.label, nonstop: q.nonstop, onScreen: !!p.box });
    if (pre) return void lookRef.current(q.mode, `question ${p.label}`, null, q.byVoice, { preset: pre, inQueue: true });
    void findProblem(q, p);
  };
  const sameLabel = (a?: string, b?: string) => {
    const n = (l?: string) => (l ?? "").toLowerCase().replace(/^(question|problem|number|q|#|no\.?)\s*/i, "").replace(/[().:\s]/g, "");
    return !!n(a) && n(a) === n(b);
  };
  /** A problem that wasn't on screen: scroll down until it is (a few tries), then work it. */
  /** Find problem p and work it: where it was (the page may have moved since), else scroll down, then up. */
  const findProblem = async (q: ProblemRun, p: Problem) => {
    const run = runId.current;
    setMood("looking");
    setBubble(`Finding ${spokenLabel(p.label)}…`);
    const moves: ("here" | "down" | "up")[] = q.area ? ["here"] : ["here", "down", "down", "down", "down", "up", "up", "up", "up", "up", "up", "up", "up"];
    let dir: "down" | "up" = "down";
    for (let k = 0; k < moves.length; k++) {
      const mv = moves[k];
      if (mv !== "here") {
        // switching to up: first go back past where it started
        const s = await window.milo.scrollPage(undefined, mv === "up", true).catch(() => null);
        if (!s || !s.ok || s.moved === false) {
          if (mv === "down" && dir === "down") {
            dir = "up";
            const firstUp = moves.indexOf("up");
            if (firstUp > k) k = firstUp - 1;
            continue;
          }
          break;
        }
        dir = mv;
        await sleep(450);
      }
      // the first try uses the box it had (if any); after a scroll, look fresh
      const r = await window.milo.look(q.mode, `question ${p.label}`, k === 0 ? p.box : null).catch(() => null);
      if (run !== runId.current || problemQ.current !== q) return;
      if (r && r.ok && r.lesson.found && r.box && sameLabel(r.label, p.label)) {
        bb("problem_found", { label: p.label, tries: k });
        return void lookRef.current(q.mode, `question ${p.label}`, null, q.byVoice, { preset: r, inQueue: true });
      }
    }
    if (run !== runId.current || problemQ.current !== q) return;
    bb("problem_not_found", { label: p.label });
    setBubble(null);
    await say(`I couldn't find ${spokenLabel(p.label)} on the page. Moving on.`);
    if (run === runId.current && problemQ.current === q) void problemsAfter();
  };
  const startProblems = async (set: ProblemRun, nonstop: boolean) => {
    problemQ.current = { ...set, nonstop, waiting: false, choosing: false };
    setOffer(null);
    const run = runId.current;
    await say(QUEUE_LINES.start(set.list.length, nonstop));
    if (run !== runId.current || !problemQ.current) return;
    problemsGo(0);
  };
  /** One problem done: straight on to the next, or wait for "next". */
  const problemsAfter = async () => {
    const q = problemQ.current;
    if (!q) return;
    const cur = q.list[q.i];
    const next = q.list[q.i + 1];
    if (!next) {
      problemQ.current = null;
      bb("problem_set_done", { n: q.list.length });
      setMood("celebrating");
      setConfetti({ x: posRef.current.x + MILO_W / 2, y: posRef.current.y + 40, seed: Date.now() });
      await say(QUEUE_LINES.done(q.list.length));
      return setBubble(null);
    }
    if (q.nonstop) {
      const run = runId.current;
      await Promise.all([say(QUEUE_LINES.next(next.label)), sleep(600)]);
      if (run !== runId.current || problemQ.current !== q) return;
      return problemsGo(q.i + 1);
    }
    q.waiting = true;
    setOffer({
      seen: `Done with ${spokenLabel(cur.label)}`,
      options: [
        { label: `Next: ${/^\d/.test(next.label) ? `#${next.label}` : next.label}`, say: "", run: () => problemsGo(q.i + 1) },
        { label: "Do the rest nonstop", say: "", run: () => ((q.nonstop = true), problemsGo(q.i + 1)) },
        { label: "Stop here", say: "", run: () => ((problemQ.current = null), setOffer(null)) },
      ],
    });
    await say(QUEUE_LINES.pause(cur.label, next.label));
    setBubble(null);
    if (q.byVoice || ears.current?.mode === "always") listen();
  };
  /** "Solve all the problems in the area I picked": the set, nonstop, in order (never a whole-page sweep). */
  // Several problems worked one at a time (with the steps), not the fast whole-page answers: a picked area
  // (unless they said to fill it in), or "one by one / stop after each".
  const areaAll = (text: string): boolean => {
    const t = text.toLowerCase();
    const fillIn = /\b(fill (it |this |them |these )?in|type (it|them|the answers?)|put (the )?answers? in)\b/.test(t);
    const fast = SHOW_ONLY.test(t); // "just show me the answers": the fast answers, inside the area
    const oneByOne = paceFrom(text) === "one";
    if (!((areaOn.current && !fillIn && !fast) || oneByOne)) return false;
    bb("route_instant", { text, kind: "problem_set_route", area: areaOn.current, oneByOne });
    void look(/\b(teach|explain|help me (do|understand))\b/.test(t) ? "teach" : "do", text, null, true, { all: wantsAll(text) || !!wantedRange(text) });
    return true;
  };

  const skipAhead = () => {
    if (!lesson) return;
    const from = runId.current;
    runId.current++;
    skipFrom.current = skipChain(skipFrom.current, from, runId.current);
    hush();
    setBubble(null);
    setRevealed(lesson.steps.length);
    setFinished(true);
    setMood("happy");
    // (the same as finish(), from the lesson as it is now, but quiet: a finished teach lesson with a check question
    // waits. With no check question yet (the fast look), the merge starts the wait when it comes, W2 round 5.)
    const fc = finishCtx.current;
    const L = fc.lesson ?? lessonRef.current;
    const mode = fc.lesson ? fc.mode : lessonModeRef.current;
    const o = yourTurn(turnRef.current, { kind: "finish", lesson: L, mode, outro: fc.outro, byVoice: false, quiet: true });
    turnRef.current = o.state;
    turnWait(o.wait);
    bb("lesson_turn", { at: "skip", check: checkKnown(finishEvent(L, mode, { outro: fc.outro })), asked: !!o.state.asked });
  };

  /** His check question and the lesson's answer: what a spoken answer is read against (W2 round 2). */
  const answerKey = () => {
    const L = lessonRef.current;
    return L?.check_question ? `${L.check_question} ${L.answer ?? ""}`.trim() : "";
  };
  /** Every line he said or wrote in this lesson, and the parts' answers. */
  const workedText = () => {
    const L = lessonRef.current;
    if (!L) return "";
    return [...L.steps.flatMap((x) => [x.say, x.write]), ...(planRef.current?.parts ?? []).map((q) => q.answer), L.answer ?? ""].filter(Boolean).join("\n");
  };
  const answerCtx = (awaiting: boolean) => (awaiting ? { answerKey: answerKey(), problemText: lessonText.current } : {});
  /** An answer to his check question goes to the grader (the AI judge). The wait moves only when the grade comes back
   *  (onFeedback, through afterCheck). spoken false = typed in the chat box: the notebook grades it as typed, so "that
   *  wasn't an answer" gets a line, never silence (W2 round 5). */
  const gradeAnswer = (text: string, spoken: boolean) => {
    notebookRef.current?.check(text, { typed: !spoken });
  };
  /** The grader's reply (typed in the notebook, or said). afterCheck (src/main/lessonDecider.ts) says what it means:
   *  "that wasn't an answer" grades nothing and keeps the wait; a wrong answer leaves one more spoken try; a second
   *  wrong one ends the wait and he offers to walk through it. graded false = not a grade at all (the check or the
   *  practice set failed): he only says the line. */
  const onFeedback = async (text: string, correct: boolean, how: { not_an_answer?: boolean; graded?: boolean; typed?: boolean } = {}) => {
    if (how.graded === false) {
      setMood("thinking");
      await say(text);
      setBubble(null);
      return setMood("happy");
    }
    const r = afterCheck(awaitingRef.current, { correct, feedback: text, not_an_answer: how.not_an_answer }, { typed: !!how.typed });
    awaitingRef.current = r.wait;
    bb("lesson_answer", { graded: r.graded, correct: r.graded && correct, retry: r.wait.on, offerHelp: r.offerHelp, typed: !!how.typed });
    if (!r.graded) {
      // (not an answer: he keeps waiting. Typed, afterCheck's short line. W2 round 17: said, never silence either:
      // one short line that he is still waiting on the answer)
      const line = r.say || (how.not_an_answer && !how.typed && r.wait.on ? WAIT_NOT_ANSWER : "");
      if (line) {
        await say(line);
        setBubble(null);
      }
      setMood("happy"); // (back from the checking look)
      if (voiceSession.current) listen();
      return;
    }
    if (correct) {
      setMood("celebrating");
      sfx.success();
      setConfetti({ x: posRef.current.x + MILO_W / 2, y: posRef.current.y + 40, seed: Date.now() });
    } else setMood("thinking");
    if (r.offerHelp) {
      walkRef.current = walkOffer(walkRef.current, { kind: "offer", at: Date.now() });
      setOffer({
        seen: "",
        options: [
          { label: "Walk me through it", say: "", run: () => ((walkRef.current = NO_OFFER), void reexplain(!!voiceSession.current)) },
          { label: "No thanks", say: "", run: () => void (walkRef.current = NO_OFFER) },
        ],
      });
    }
    await say(r.say);
    setBubble(null);
    setMood("happy");
    if (!correct && voiceSession.current) listen(); // let them try again out loud (one more spoken try), or say yes to the walk-through
  };

  // ---- hands: do things on the computer -------------------------------------------
  /** Do something on the computer. Resolves true if it finished (so a chain can continue). */
  const runTask = useCallback(
    async (task: string, byVoice = true, partOfChain = false): Promise<boolean> => {
      if (!(await window.milo.handsAccess())) {
        await say("I need permission to use your keyboard and mouse. Turn on Terminal in System Settings, Privacy and Security, Accessibility, then restart me.");
        setBubble(null);
        return false;
      }
      endSweepRun();
      runId.current++;
      setBusy(false); // (a look still on its way is dropped, and never clears it)
      hush();
      setChatOpen(false);
      hover(false);
      setWorking(true);
      pendingTask.current = null;
      lastStepSay.current = "";
      lastStepPoint.current = null;
      setMood("looking");
      setBubble("On it!");
      // You just rephrased: tell the planner the last try failed, so it picks a different, more direct way.
      const hint = retryHint.current && Date.now() - retryHint.current.at < 60000 ? retryHint.current : null;
      retryHint.current = null;
      const r: Awaited<ReturnType<typeof window.milo.task>> = await window.milo.task(
        hint ? `${task}\n(The student is repeating themselves: the last try at "${hint.was}" didn't do what they wanted. Do it a different, more direct way this time. For a whole app, quit or open the app itself instead of pressing keys inside a page.)` : task
      );
      setWorking(false);
      endedAtHome(!r.ok ? "Couldn't finish" : r.status === "stopped" ? "Stopped" : r.status === "ask" || r.status === "blocked" ? "Needs you" : r.status === "done" && r.unsure ? "Take a look" : r.replayed ? FROM_MEMORY : "Done"); // (done from memory, webagent.ts: no AI)
      // Done working: hop back to his spot first (bottom right by default), THEN say what he did.
      await moveTo(home(), "jump");
      if (!r.ok) {
        setMood("thinking");
        await say(r.text);
        setBubble(null);
        return false;
      }
      if (r.theirs) return theirsAloneRef.current(r.text, () => void workRef.current(task, byVoice)), false; // (it looks like a real test: he asks)
      if (r.status === "blocked") {
        // a sign-in, 2-step code or "are you human" check: his job is to wait, not to fail
        blockedTask.current = { task, at: Date.now() };
        bb("task_blocked", { task: task.slice(0, 120) });
        setMood("thinking");
        await say(r.text);
        setBubble(null);
        return false;
      }
      if (r.status === "ask") {
        pendingTask.current = task;
        pendingAsked.current = { text: r.text, at: Date.now() };
        setMood("happy");
        await say(r.text);
        setBubble(null);
        if (/\?\s*$/.test(r.text)) waitForAnswer(); // a yes/no question: ding, then just say yes
        else listen();
        return false;
      }
      if (r.status === "stopped") {
        if (quietStop.current) {
          quietStop.current = false;
          return false;
        }
        setMood("idle");
        await say("Stopped!");
        setBubble(null);
        return false;
      }
      if (r.status === "quick") {
        // Instant command (open an app, new tab…) already happened. Anything left gets routed:
        // homework ("…and solve the problem") or more computer work ("…and write a poem").
        setMood("happy");
        if (!r.rest && Date.now() < homeQuietUntil.current) window.milo.home.echo("said", "Done."); // (typed at home: never a silent end)
        if (r.rest) {
          const intent = parse(r.rest, { inLesson: false, awaitingAnswer: false });
          if (intent.kind === "look" && !partOfChain) {
            setMode(intent.mode);
            look(intent.mode, intent.request, null, byVoice);
            return true;
          }
          return runTask(`${r.rest}\n(Already done: ${(r.did ?? []).join("; ")})`, byVoice, partOfChain);
        }
        await sleep(partOfChain ? 400 : 1200);
        setBubble(null);
        return true;
      }
      // Finished.
      if (partOfChain) {
        setMood("happy");
        await say((r.text || "Found it.").trim());
        setBubble(null);
        return true;
      }
      setMood("happy");
      await say((r.text || "Done.").trim()); // all of it: what he found is the point (out loud only its start)
      setBubble(null);
      if (byVoice) listen();
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [say, hover, listen, look]
  );

  // ---- Startup check: anything broken (permissions, D2L sign-in) is said once, up front ----
  const startupChecked = useRef(false);
  useEffect(() => {
    if (setup || startupChecked.current) return;
    // (marked done only once it really runs: dev mode starts effects twice and cancels the first)
    const t = window.setTimeout(async () => {
      if (startupChecked.current) return;
      startupChecked.current = true;
      const r = await window.milo.startupCheck(portal || undefined).catch(() => ({ problems: [] as { kind: string; text: string }[] }));
      if (portal && !r.problems.some((p) => p.kind === "d2l")) {
        void ensureFeed(); // signed in: grab the backup link if we don't have it
        void syncClasses();
      }
      if (!r.problems.length) return;
      setMood("thinking");
      // (with Aevos a permission is asked for when it is needed, with its reason: never read out at the start)
      for (const p of r.problems.filter((x) => x.text && !(newBaseRef.current && ["screen", "hands", "mic"].includes(x.kind))).slice(0, 2)) await say(p.text);
      setBubble(null);
      if (r.problems.some((p) => p.kind === "d2l")) void fixD2l().then((ok) => ok && startBrief(false)); // Chrome first, then Milo's own sign-in
    }, 6000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup]);

  // ---- Jobs: long tasks that finish (plan -> do -> check each step -> retry -> final check) ----------
  const [job, setJob] = useState<MiloJob | null>(null);
  const jobRef = useRef<MiloJob | null>(null);
  jobRef.current = job;
  const jobSaid = useRef<string>("");
  // Google: an email waiting to be sent, or an event waiting to be added: both need a yes
  const pendingGoogle = useRef<{ kind: "send"; draftId: string; /** who it is for, in his words and theirs */ to: string; at: number } | { kind: "event"; ev: { title: string; start: string; end?: string; where?: string }; at: number } | null>(null);
  const googleConnecting = useRef(false);
  // ---- Follow-up answers, like Alexa/Siri: after Milo ASKS something, the mic opens for a short
  // answer with no "Milo" needed. The clock starts when he stops talking, gets longer once you start
  // speaking, and only yes/no style answers count. Silence = nothing happens.
  const answerUntil = useRef(0);
  /** the last request was typed, not said */
  const typedAsk = useRef(true);
  /** they turned the mic off (or its minute was up): it stays off until they press it or say "Milo" */
  const micStopped = useRef(false);
  /** when they last pressed talk or said "Milo": three minutes on, he doesn't keep reopening it (a lesson is a conversation: there he does) */
  const lastAsked = useRef(0);
  /** Would opening it now be his own idea? Hands-free is their setting: the mic is on already, so nothing changes there. */
  const micNotAsked = () => ears.current?.mode !== "always" && !restoreHandsFree.current && (typedAsk.current || micStopped.current || !!ears.current?.timeUp || (!lessonRef.current && Date.now() - lastAsked.current > 180e3));
  /** He asked something and waits for the answer (no "Milo" needed): the look shows he's listening. Read every frame. */
  const awaitingNow = useRef(() => {
    const now = Date.now();
    if (testDeaf.current || pendingRef.current) return false;
    return opening.current.pending(now) || !!partCtl.current?.waiting() || answerUntil.current > now;
  });
  /** The follow-up window (no "Milo" needed): listening only once he's resting (characterState `following`). */
  const followingNow = useRef(() => !testDeaf.current && !pendingRef.current && ears.current?.mode === "always" && followUntil.current > Date.now());
  const answerTimer = useRef<number | undefined>(undefined);
  const [answering, setAnswering] = useState<string | false>(false); // the hint on the glowing tag
  const pendingAddr = useRef<{ request: string; name: string; at: number } | null>(null);
  const ANSWER_MS = 8000;
  const answerTick = useRef(() => {});
  answerTick.current = () => {
    if (!answerUntil.current) return;
    const left = answerUntil.current - Date.now();
    if (left > 0) {
      answerTimer.current = window.setTimeout(() => answerTick.current(), left + 50);
      return;
    }
    answerUntil.current = 0;
    setAnswering(false);
    ears.current?.stopExpect();
    bb("answer_window_end", { why: "no answer" });
    setMood((m) => (m === "listening" ? "idle" : m));
  };
  const waitForAnswer = (hint = "say yes or no") => {
    if (micNotAsked()) return void bb("mic_not_opened", { why: "typed_answer" }); // (the question waits; a typed yes answers it)
    answerUntil.current = Date.now() + ANSWER_MS;
    followUntil.current = Math.max(followUntil.current, answerUntil.current);
    setAnswering(hint);
    setMood("listening");
    ears.current?.mute(false); // open the mic now, before the ding, so an instant "yes" is caught
    // (hands-free: the answer skips "Milo" only right after a line the student surely aimed at Milo, and never
    // past the chain limit)
    const exp = expectMsFor({ now: Date.now(), ms: ANSWER_MS + 4000, lastTrustedAt: lastTrustedAt.current, mode: ears.current?.mode ?? "off" });
    if (exp > 0) ears.current?.expect(exp);
    sfx.chime(); // the "I'm listening" sound, like Siri's ding
    bb("answer_window_open", { ms: ANSWER_MS });
    window.clearTimeout(answerTimer.current);
    answerTimer.current = window.setTimeout(() => answerTick.current(), ANSWER_MS + 50);
    if (ears.current && ears.current.mode !== "always") void listen();
  };
  const endAnswer = (why: string) => {
    if (!answerUntil.current) return;
    answerUntil.current = 0;
    window.clearTimeout(answerTimer.current);
    setAnswering(false);
    ears.current?.stopExpect();
    bb("answer_window_end", { why });
  };
  // Proof after a Google action: a little "View in Calendar" button, so the student can check it really happened.
  const [proof, setProof] = useState<{ label: string; url: string } | null>(null);
  const proofTimer = useRef<number | undefined>(undefined);
  const showProof = (r: GoogleReply) => {
    if (!r.ok || !r.link) return;
    window.clearTimeout(proofTimer.current);
    setProof({ label: r.linkLabel || "Open it", url: r.link });
    proofTimer.current = window.setTimeout(() => setProof(null), 30000);
  };
  const startDraft = (request: string) => {
    setMood("thinking");
    setBubble("Writing it…");
    void window.milo.google.draft(request).then((r) => {
      if (r.ok && r.draftId) pendingGoogle.current = { kind: "send", draftId: r.draftId, to: `${r.to ?? ""} ${request}`, at: Date.now() };
      if (!r.ok && r.needAddress) pendingAddr.current = { request, name: r.needAddress, at: Date.now() };
      setMood(r.ok ? "happy" : "thinking");
      showProof(r);
      say(r.text).then(() => {
        setBubble(null);
        if (r.ok && pendingGoogle.current) waitForAnswer();
        else if (pendingAddr.current) waitForAnswer("say their email");
      });
    });
  };
  const googleVoice = (text: string): boolean => {
    const t = text.toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim();
    const pa = pendingAddr.current;
    if (pa && Date.now() - pa.at < 60e3) {
      const addr = spokenEmail(text);
      if (addr) {
        endAnswer("address");
        pendingAddr.current = null;
        hush();
        const esc = pa.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const req = new RegExp(esc, "i").test(pa.request) ? pa.request.replace(new RegExp(esc, "i"), addr) : `${pa.request} (send it to ${addr})`;
        bb("google_voice", { do: "draft", from: "address_answer" });
        startDraft(req);
        return true;
      }
      if (parseAnswer(t) === "no") {
        endAnswer("no");
        pendingAddr.current = null;
        say("Okay, never mind the email.").then(() => setBubble(null));
        return true;
      }
    }
    const pg = pendingGoogle.current;
    if (pg && Date.now() - pg.at < 60e3) {
      const ans = parseAnswer(pg.kind === "send" ? yesTo(t, pg.to) : t);
      if (ans === "yes") {
        endAnswer("yes");
        pendingGoogle.current = null;
        setMood("thinking");
        void (pg.kind === "send" ? window.milo.google.send(pg.draftId) : window.milo.google.eventAdd(pg.ev)).then((r) => {
          if (r.ok) sfx.success();
          setMood(r.ok ? "happy" : "thinking");
          showProof(r);
          say(r.text).then(() => setBubble(null));
        });
        return true;
      }
      if (ans === "no") {
        endAnswer("no");
        pendingGoogle.current = null;
        if (/^(?:stop|cancel)\b/.test(t)) stopLoading(); // (it may be about what he is doing now, too)
        say(pg.kind === "send" ? "Okay, I won't send it. It's still in your drafts." : "Okay, I won't add it.").then(() => setBubble(null));
        return true;
      }
    }
    // Two answers back to back: keep each one short (top 3), like Alexa does.
    const brief = (x: string) => {
      const list = x.match(/^([^:]+):\s*(.+)$/);
      if (list) {
        const items = list[2].replace(/\.\s*$/, "").split(/,\s+(?=[A-Z0-9])/);
        return items.length > 3 ? `${list[1]}: ${items.slice(0, 3).join(", ")}, and ${items.length - 3} more.` : x;
      }
      const sents = x.split(/(?<=\.)\s+/);
      return sents.length > 3 ? sents.slice(0, 3).join(" ") : x;
    };
    // Two questions in one breath: answer both, in order.
    const multi = parseGoogleMulti(text);
    if (multi) {
      hush();
      setMood("thinking");
      bb("google_voice", { do: multi.map((m) => m.do).join("+") });
      void (async () => {
        for (const m of multi) {
          const r = m.do === "calendar" ? await window.milo.google.calendar(m.days, m.range) : await window.milo.google.mail();
          setMood(r.ok ? "happy" : "thinking");
          await say(r.ok ? brief(r.text) : r.text);
          if (!r.ok) break;
        }
        setBubble(null);
      })();
      return true;
    }
    const ga = parseGoogle(text);
    if (!ga) return false;
    hush();
    const reply = (r: GoogleReply) => {
      setMood(r.ok ? "happy" : "thinking");
      showProof(r);
      say(r.text).then(() => setBubble(null));
    };
    if (ga.do === "connect") {
      if (googleConnecting.current) return true; // already waiting on the sign-in
      googleConnecting.current = true;
      setBubble("Opening Google sign-in…");
      say("Sign in with Google in your browser, and I'll be connected.").then(() => setBubble(null));
      void window.milo.google.connect().then((r) => {
        googleConnecting.current = false;
        reply(r);
      });
    } else if (ga.do === "calendar") void window.milo.google.calendar(ga.days, ga.range).then(reply);
    else if (ga.do === "mail") void window.milo.google.mail().then(reply);
    else if (ga.do === "doc") void window.milo.google.doc(ga.title).then(reply);
    else if (ga.do === "draft") startDraft(ga.request); else if (ga.do === "event") {
      setMood("thinking");
      void window.milo.google.eventParse(ga.request).then((r) => {
        if (r.ok && r.ev) pendingGoogle.current = { kind: "event", ev: r.ev, at: Date.now() };
        setMood(r.ok ? "happy" : "thinking");
        say(r.text).then(() => {
          setBubble(null);
          if (r.ok && pendingGoogle.current) waitForAnswer();
        });
      });
    }
    bb("google_voice", { do: ga.do });
    return true;
  };
  const jobActive = (j: MiloJob | null) => !!j && ["planning", "running", "checking"].includes(j.status);
  useEffect(
    () =>
      window.milo.onJob((j) => {
        setJob(j);
        setWorking(jobActive(j));
        // say each new outcome once
        const key = `${j.id}:${j.status}`;
        if (jobSaid.current === key) return;
        jobSaid.current = key;
        if (j.status === "done") {
          if (j.summary === IS_IT_REAL) return theirsAloneRef.current(j.summary, () => void workRef.current(j.goal, false));
          sfx.success();
          setMood("happy");
          setConfetti({ x: posRef.current.x + MILO_W / 2, y: posRef.current.y + 40, seed: Date.now() });
          void moveTo(home(), "jump");
          say(j.summary || "All done.").then(() => setBubble(null));
        } else if (j.status === "needs_you") say(`${j.question ?? "Should I go ahead?"} Say yes to go ahead.`).then(() => setBubble(null));
        else if (j.status === "stuck") say(`${j.question ?? "I got stuck."} Say keep going and I'll try again.`).then(() => setBubble(null));
        else if (j.status === "stopped") say("Stopped. Say keep going and I'll pick up right where I left off.").then(() => setBubble(null));
        else if (j.status === "failed") say(j.question || "That didn't work.").then(() => setBubble(null));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  /** Do a computer task: a long, multi-part one becomes a job (planned, checked, finished); a quick one just runs. */
  const work = async (task: string, spoken: boolean) => {
    const find = findingOf(task); // wanting to know something is research, whatever window they named
    if (find) return void startResearch(find.question, spoken, false, find);
    // writing on a document is the doc agent's job, never screen clicks
    const low = task.toLowerCase();
    if (WRITING_WORK.test(low) && WRITING_VERB.test(low) && !/\b(open|go to|close|share|download|print|email|send|submit|upload|rename)\b/.test(low.split(/[.!?]/)[0])) {
      bb("route_instant", { text: task.slice(0, 160), kind: "writing_not_screen" });
      return void startEdit(task);
    }
    if (!(await window.milo.jobIs(task).catch(() => false))) return runTask(task, spoken);
    bb("route_job", { task: task.slice(0, 200) });
    hush();
    setChatOpen(false);
    setMood("thinking");
    setBubble("Planning it out…");
    void window.milo.jobStart(task);
    return true;
  };
  /** Voice for jobs: "stop", "keep going", "yes go ahead", "what are you doing". */
  const jobVoice = (text: string): boolean => {
    const t = text.toLowerCase().replace(/[.!?,]+/g, " ").replace(/\s+/g, " ").trim();
    const j = jobRef.current;
    // after "sign in for me": "ok I'm in" picks the task back up
    const bt = blockedTask.current;
    if (bt && Date.now() - bt.at < 15 * 60e3 && !(j && ["needs_you", "stuck"].includes(j.status)) && /^(?:(?:keep going|continue|i'?m in(?: now)?|i'?m signed in|signed in|i'?m done|done|ok(?:ay)?|go(?: ahead)?|all set|got it|go on|try (?:it )?again|now|please|milo)(?: |$))+$/.test(t)) {
      blockedTask.current = null;
      setBubble("Picking it back up…");
      void runTask(bt.task, true);
      return true;
    }
    if (jobActive(j) && /^(stop|cancel|pause|hold on|wait|quit it|stop the job)\b/.test(t)) {
      void window.milo.jobStop();
      return true;
    }
    // "submit it" / "turn it in" after he finished: graded work is always the student's click
    if (j?.status === "done" && Date.now() - j.updatedAt < 60 * 60e3 && /^(submit|turn (it|this|that) in|hand (it|this) in|go ahead and (submit|turn it in))\b/.test(t)) {
      bb("submit_after", { declined: true });
      say("That one's yours to click. It's open and ready: look it over, then hit Submit. I never turn in graded work.").then(() => setBubble(null));
      return true;
    }
    if (j?.status === "needs_you" && (parseAnswer(text) === "yes" || /^(?:(?:yes|please) )?(?:submit(?: it)?|turn (?:it|this) in|hand it in|approved?)(?: now| please)?$/.test(t))) {
      setBubble("Going!");
      void window.milo.jobResume(true);
      return true;
    }
    if (/^(keep going|continue|resume|go on|carry on|pick (it |that )?(back )?up|finish (it|that|the job|what you were doing)|try again)(?: (?:now|please|milo))*$/.test(t) && j && ["stopped", "paused", "stuck", "needs_you"].includes(j.status)) {
      setBubble("Picking up where I left off…");
      void window.milo.jobResume(false);
      return true;
    }
    if (j && jobActive(j) && /^(what are you (doing|working on)|status|how'?s it going|where are you at)\b/.test(t)) {
      const cur = j.steps.find((s) => s.status === "doing" || s.status === "retrying");
      const n = j.steps.filter((s) => s.status === "done").length;
      say(`${n} of ${j.steps.length} done. ${cur ? `Now: ${cur.do.split("\n")[0]}` : ""}`).then(() => setBubble(null));
      return true;
    }
    return false;
  };

  // ---- "Start my stats homework": the Game Plan ---------------------------------------------------
  // Finds the assignment (D2L), opens it, reads it, splits it into small steps (step 1 is tiny), coaches each step.
  const [gp, setGp] = useState<SavedPlan | null>(null);
  const [gpPop, setGpPop] = useState<number | null>(null);
  const gpRef = useRef<SavedPlan | null>(null);
  gpRef.current = gp;
  const hwRun = useRef(0);
  const loadRun = useRef(0); // bumped by "stop": a quiz, an answer from D2L or a reading still on its way opens nothing
  const stopLoadingRef = useRef(() => {});
  const stopHereRef = useRef(() => {});
  /** He asked "is it practice, or does your teacher allow AI on it?" (src/main/testWord.ts): what he does once they say yes. */
  const testAsk = useRef<{ at: number; again: () => void; text: string; item: string } | null>(null);
  /** Their word, for the next few minutes, and what it was about: a line of theirs, or one thing that is due. */
  const testOk = useRef<{ at: number; text: string; item: string } | null>(null);
  const dueKey = (i: { title: string; course: string }) => `${i.course}|${i.title}`.toLowerCase();
  const testAsked = () => (testAsk.current && Date.now() - testAsk.current.at < 3 * 60e3 ? testAsk.current : null);
  const takesWord = (item?: { title: string; course: string }) => {
    const w = testOk.current;
    if (!w || Date.now() - w.at >= 10 * 60e3) return false;
    if (item) w.item ||= dueKey(item); // (said about "my quiz": the first one it opens is that one)
    return !item || w.item === dueKey(item);
  };
  /** "Do my stats quiz 2" after their word on quiz 1, or on another class's: that one is asked about too. */
  const otherTest = (text: string) => {
    const was = testOk.current?.text ?? "", n = (t: string) => (t.match(/\d+/g) ?? []).join(), c = (t: string) => classIn(t, aevosClasses.current);
    return (!!n(text) && n(text) !== n(was)) || (!!c(text) && !!c(was) && c(text) !== c(was));
  };
  const tapForMe = () => void say("Tap one of the buttons for me.").then(() => setBubble(null)); // (a yes from who knows whom)
  const answerTest = (w: "ok" | "no", spoken: boolean) => {
    const ask = testAsk.current;
    testAsk.current = null;
    setOffer(null);
    bb("their_test_answer", { ok: w === "ok" });
    window.milo.setContext?.({ testWord: w });
    testOk.current = w === "ok" ? { at: Date.now(), text: ask?.text ?? "", item: ask?.item ?? "" } : null;
    if (w === "no" || !ask) return theirsAlone(THEIR_TEST);
    routeCache.current.clear(); // (what the router made of it before they said so)
    const run = stopRun.current, home = Date.now() < homeQuietUntil.current, line = lastAsk.current;
    // (read, not heard: he starts right away instead of waiting for the line to be read)
    const said = say(YOUR_WORD).catch(() => {}); // (his voice failing never loses what they asked for)
    void (voiceRef.current && !home ? said : Promise.race([said, sleep(1200)])).then(() => {
      if (stopRun.current !== run || lastAsk.current !== line) return; // ("stop", or something new, while he said it)
      setBubble(null);
      if (home && !spoken) homeQuietUntil.current = Date.now() + 120e3;
      ask.again();
    });
  };
  /** It looks like a real quiz or exam (src/main/theirTest.ts): he asks once and takes their word. One they said is real and not
   *  allowed is theirs alone: one kind line, and a button to get ready for it. */
  const theirsAlone = (line = THEIR_TEST, again?: () => void, item?: { title: string; course: string }) => {
    progress.current.answered();
    if (line === IS_IT_REAL) {
      const text = lastAsk.current, sure = turnTrusted.current, typed = typedAsk.current;
      testAsk.current = { at: Date.now(), again: again ?? (() => routeAgain(text, !typed, sure)), text, item: item ? dueKey(item) : "" };
      setMood("thinking");
      const b = (label: string, w: "ok" | "no") => ({ label, say: "", run: () => answerTest(w, false) });
      setOffer({ seen: "", options: [b("It's practice", "ok"), b("My teacher allows it", "ok"), b("It's a real test", "no")] });
      return void say(line).then(() => setBubble(null));
    }
    setMood("happy");
    const cls = nameOf(classHere(lastAsk.current) ?? null);
    setOffer({ seen: "", options: [{ label: "Get me ready", say: "", run: () => openKitVia("study", `get me ready for my ${cls ? `${cls} ` : ""}test: teach me what it covers, then quiz me`, { via: "button", sure: true, spoken: false }) }] });
    void say(line).then(() => setBubble(null));
  };
  const planSync = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showPlan = (sp: SavedPlan) => {
    savePlan(sp);
    // follow you to your other Macs a few seconds after each change
    if (planSync.current) clearTimeout(planSync.current);
    planSync.current = setTimeout(() => void syncPlans(), 4000);
    gpRef.current = sp;
    setGp(sp);
  };
  const stepLine = (sp: SavedPlan, i: number) => {
    const st = sp.plan.steps[i];
    return st ? `Step ${i + 1}: ${st.text}. About ${st.minutes} minutes.` : "";
  };
  const CHEER = ["Nice.", "Boom.", "One down.", "Let's go.", "Easy.", "Nailed it."];
  const finishStep = async (i?: number) => {
    const sp = gpRef.current;
    if (!sp) return;
    const k = i ?? nextStep(sp);
    if (k < 0 || k >= sp.plan.steps.length || sp.done.includes(k)) return;
    const next: SavedPlan = { ...sp, done: [...sp.done, k], at: Date.now() };
    showPlan(next);
    setGpPop(k);
    setTimeout(() => setGpPop((x) => (x === k ? null : x)), 900);
    bb("homework_step_done", { step: k + 1, of: sp.plan.steps.length });
    const n = nextStep(next);
    if (n < 0) {
      sfx.success();
      setMood("happy");
      setConfetti({ x: posRef.current.x + MILO_W / 2, y: posRef.current.y + 40, seed: Date.now() });
      await say(`That's every step of ${sp.plan.title}. Submit it and you're done. Proud of you.`);
      setBubble(null);
      return;
    }
    sfx.tick();
    await say(`${CHEER[Math.floor(Math.random() * CHEER.length)]} ${stepLine(next, n)}`);
    setBubble(null);
  };
  const undoStep = (i?: number) => {
    const sp = gpRef.current;
    if (!sp || !sp.done.length) return;
    const k = i ?? sp.done[sp.done.length - 1];
    showPlan({ ...sp, done: sp.done.filter((x) => x !== k), at: Date.now() });
  };
  /** "skip": that step moves to the end; everything stays checked off where it was. */
  const skipStep = (i?: number) => {
    const sp = gpRef.current;
    if (!sp) return;
    const k = i ?? nextStep(sp);
    if (k < 0 || k >= sp.plan.steps.length - 1) return;
    const order = sp.plan.steps.map((_s, j) => j).filter((j) => j !== k).concat(k);
    const steps = order.map((j) => sp.plan.steps[j]);
    const done = sp.done.map((d) => order.indexOf(d));
    const next = { ...sp, plan: { ...sp.plan, steps }, done, at: Date.now() };
    showPlan(next);
    say(`Okay, saving that for last. ${stepLine(next, nextStep(next))}`).then(() => setBubble(null));
  };
  const stepWithMe = (i?: number, byVoice = false) => {
    const sp = gpRef.current;
    if (!sp) return;
    const k = i ?? nextStep(sp);
    const st = sp.plan.steps[k];
    if (!st) return;
    bb("homework_with_me", { step: k + 1, text: st.text });
    setMode("teach");
    look("teach", `Coach me through step ${k + 1} of my game plan for "${sp.plan.title}": ${st.text}. ${st.detail} Only this step. Find it on my screen.`, null, byVoice);
  };
  const planLockIn = () => {
    const sp = gpRef.current;
    if (!sp || lockOn) return;
    const left = sp.plan.steps.reduce((a, st, j) => a + (sp.done.includes(j) ? 0 : st.minutes), 0);
    lockRef.current?.start(Math.min(90, Math.max(10, left)), sp.plan.title);
  };
  const closePlan = () => {
    gpRef.current = null;
    setGp(null);
  };
  const startHomework = async (text: string, byVoice: boolean, hw: { target: string; here: boolean }, preset?: { title: string; course: string; due: string }) => {
    if (preset && onlyTeach(preset) && !takesWord(preset)) return theirsAlone(IS_IT_REAL, () => void startHomework(text, byVoice, hw, preset), preset); // (it looks like a real test: he asks)
    const id = ++hwRun.current;
    hush();
    setChatOpen(false);
    setRingOpen(false);
    closePlan();
    if (!hw.here && portal) {
      let items: { title: string; course: string; due: string }[] = [];
      try {
        items = JSON.parse(localStorage.getItem("milo.briefItems") || "[]");
      } catch {
        /* ignore */
      }
      const cls = hw.target && !preset ? await window.milo.kit.classFor(hw.target).catch(() => null) : null;
      const words = [hw.target, cls?.name, cls?.code].filter(Boolean).map((w) => String(w).toLowerCase());
      const item = preset ?? items.find((it) => (!words.length && !onlyTeach(it)) || words.some((w) => `${it.course} ${it.title}`.toLowerCase().includes(w)));
      if (item && onlyTeach(item) && !takesWord(item)) return theirsAlone(IS_IT_REAL, () => void startHomework(text, byVoice, hw, item), item); // (he asks here too)
      const course = item?.course || cls?.name || hw.target;
      // The fast, sure way: read the assignment straight from D2L and open its page for them. Clicking through
      // Chrome is only the fallback (it stalls on sign-in pages and slow loads).
      let opened = false;
      if (item) {
        setMood("looking");
        setBubble(`Opening ${item.title}…`);
        const a = await window.milo.assignmentOpen({ portal, title: item.title, course: item.course, show: true }).catch(() => null);
        if (id !== hwRun.current) return;
        if (a?.ok && a.missing?.includes("syllabus")) return void askForSyllabus(a.course, () => void startHomework(text, byVoice, hw, preset));
        if (a?.ok) {
          bb("homework_direct", { kind: a.kind, course: a.course });
          setBubble("Reading the assignment…");
          const r = await window.milo.gameplan(text, { text: a.text, url: a.url, title: a.name });
          if (id !== hwRun.current) return;
          if (r.ok && r.data.found) return void showGamePlan(r.data, preset ?? item);
          // couldn't plan from D2L's text alone: read the page that's opening in Chrome instead
          opened = true;
          await new Promise((ok) => setTimeout(ok, 2500));
        }
      }
      if (!opened && (item || course)) {
        setMood("happy");
        await say(item ? `Let's go. Opening ${item.title}.` : `Let's go. Finding your ${course} homework.`);
        if (id !== hwRun.current) return;
        const ok = await runTask(
          item
            ? `In Chrome, go to ${portal}, open my ${item.course} course, and open the assignment "${item.title}"${item.due ? ` (due ${item.due})` : ""}. Stop as soon as the assignment's own page is open.`
            : `In Chrome, go to ${portal}, open my ${course} course, and open the next assignment that's due. Stop as soon as the assignment's own page is open.`,
          byVoice,
          true
        );
        if (id !== hwRun.current) return;
        if (!ok) {
          await say("Open the assignment page and say “start this.” I'll take it from there.");
          setBubble(null);
          return;
        }
      }
    }
    setMood("looking");
    setBubble("Reading the assignment…");
    const r = await window.milo.gameplan(text);
    if (id !== hwRun.current) return;
    if (!r.ok && r.text === IS_IT_REAL) return theirsAlone(r.text, () => void startHomework(text, byVoice, hw, preset));
    if (!r.ok) {
      setMood("idle");
      await say(r.text);
      setBubble(null);
      return;
    }
    if (!r.data.found) {
      setMood("thinking");
      await say(r.data.missing || "Open the assignment and say “start this.”");
      setBubble(null);
      return;
    }
    await showGamePlan(r.data, preset);
  };
  /** Show the game plan and say the first step. */
  const showGamePlan = async (data: GamePlan, preset?: { title: string; course: string; due: string }) => {
    setBubble(null);
    const r = { data };
    const key = planKey(r.data);
    const old = loadPlans().find((x) => x.key === key && x.plan.steps.length === r.data.steps.length);
    const sp: SavedPlan = { key, plan: r.data, done: old?.done ?? [], at: Date.now() };
    showPlan(sp);
    sfx.lock();
    setMood("happy");
    bb("homework_plan_shown", { title: r.data.title, steps: r.data.steps.length, minutes: r.data.total_minutes, resumed: !!old?.done.length });
    let told = true;
    try {
      told = localStorage.getItem("milo.toldCanDo") === "1";
      localStorage.setItem("milo.toldCanDo", "1");
    } catch {
      /* ignore */
    }
    const canDo = told ? "" : " Anytime, say “do it for me” and I'll do the whole thing, or “teach me” and I'll explain it first.";
    await say(old?.done.length ? `Welcome back. ${stepLine(sp, nextStep(sp))}` : `${r.data.say}${canDo}`);
    setBubble(null);
    const item = preset ?? { title: r.data.title, course: r.data.course, due: r.data.due };
    offerRef.current = { item, at: Date.now(), mode: "do_only" };
  };
  /** "Write a 5 page paper on…": Milo plans, finds real sources, and writes it into a Google Doc live. */
  const paperTopic = useRef<{ base: string; at: number } | null>(null);
  /** Optional syllabus rules: if the student asked Milo to follow this class's rules and they say no, say why and stop. */
  const heldBack = async (act: "check" | "write" | "fill", said: string) => {
    // a rules check that can't run holds back (fails closed), it never waves the work through
    const r = await window.milo.rules.check(act, said).catch(() => ({ ok: false as const, text: "I couldn't check your class rules for this just now, so I held off. Try again in a moment." }));
    if (r.ok) return false;
    setMood("idle");
    say(r.text || "Your syllabus rules for this class say no to that.").then(() => setBubble(null));
    return true;
  };
  const startPaper = async (text: string) => {
    if (atAevos()) return void makeFile({ ...(fileAsk(text) ?? { what: "doc", kind: "paper", text, google: false, as: "", bare: false, open: false, from: false }) }, false, text);
    if (await heldBack("write", text)) return;
    paperTopic.current = null;
    hush();
    setChatOpen(false);
    setMood("thinking");
    bb("paper_start", {});
    const first = window.milo.paper(text, name || undefined);
    // the main side answers right away when something's missing (no topic, no Google)
    const quick = await Promise.race([first, new Promise<null>((r) => setTimeout(() => r(null), 600))]);
    if (quick && !quick.ok) {
      setMood("idle");
      await say(quick.text);
      setBubble(null);
      if (quick.needTopic) {
        paperTopic.current = { base: text, at: Date.now() };
        waitForAnswer("say the topic");
      }
      return;
    }
    await say(/\b(help me|with me|together|outline)\b/i.test(text) ? "On it. I'll find real sources and lay out the plan in a Google Doc." : "On it. I'll find real sources and write it in a Google Doc. You can watch it appear.");
    const r = await first;
    setMood(r.ok ? "happy" : "thinking");
    if (r.ok) sfx.success();
    await say(r.text);
    setBubble(null);
  };
  // ---- writing help on the student's real work -------------------------------------------------
  // live narration while Milo works in their doc / D2L ("Reading your paper…", "Editing 4 of 12: run-on sentence")
  useEffect(
    () =>
      window.milo.onWritingLive((p) => {
        if (!writingOn.current) return;
        if (paperRef.current?.phase === "reading") setPaper((x) => (x && x.phase === "reading" ? { ...x, status: p.text } : x));
        setBubble(p.n ? `${p.i}/${p.n} · ${p.text}` : p.text);
      }),
    []
  );
  // changes stream into the panel as Milo writes them
  useEffect(
    () =>
      window.milo.onPaperRows((p) => {
        if (!writingOn.current) return;
        setPaper((x) => (x && x.phase === "reading" ? { ...x, rows: p.rows, status: `Writing changes… ${p.n}` } : x));
      }),
    []
  );
  // the paper panel opens the moment the paper is read (the changes arrive a few seconds later)
  useEffect(
    () =>
      window.milo.onPaperOpen((p) => {
        if (!writingOn.current) return;
        setPaperOff(new Set());
        setPaper({ phase: "reading", title: p.title, rows: p.rows, source: p.source === "text" ? "text" : "gdoc", status: "Reading your paper…" });
      }),
    []
  );
  const closeWriting = () => {
    setEdits(null);
    setSources(null);
    if (discussion) void window.milo.discussionClose?.().catch(() => {}); // forget the draft: the next ask starts fresh
    setDiscussion(null);
    setClasses(null);
    setAsking(null);
    setWork(null);
    hover(false);
  };
  const writingStart = (line: string) => {
    hush();
    setChatOpen(false);
    closeWriting();
    writingOn.current = true;
    setWritingBusy(true);
    setMood("writing");
    setBubble(line);
  };
  const writingEnd = () => {
    writingOn.current = false;
    setWritingBusy(false);
  };
  const editAsk = useRef("");
  /** Any paper work: an open Google Doc, pasted text, or a file. The paper panel shows the result; nothing is
   *  written until they accept. */
  const paperRun = useRef(0);
  const runPaper = async (get: () => Promise<MiloPaperResult>, onPick?: (docs: { id: string; title: string }[]) => void) => {
    writingStart("Opening your paper…");
    const run = ++paperRun.current;
    const r = await get().catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
    writingEnd();
    if (run !== paperRun.current) return; // they closed it (or asked again) while he was working
    if (!r.ok) {
      setPaper(null);
      setMood("idle");
      if ("docs" in r && r.docs?.length) onPick?.(r.docs);
      await say(r.text);
      return setBubble(null);
    }
    if (!r.view) {
      // a question about the paper (or nothing to change): just say it
      setPaper(null);
      setMood("idle");
      const miss = r.requirements.filter((x) => !x.met);
      const checklist = r.assignment && r.requirements.length && !/\brequire|meet|rubric|assignment\b/i.test(r.answer) ? ` For ${r.assignment.split(" · ")[0]}: ${r.requirements.length - miss.length} of ${r.requirements.length} met${miss.length ? `; still missing ${miss.slice(0, 3).map((x) => x.req).join(", ")}` : ""}.` : "";
      await say([r.answer || r.summary, checklist, r.cant ? `I can't do this part here: ${r.cant}` : "", r.unmatched].filter(Boolean).join(" "));
      return setBubble(null);
    }
    const v = r.view;
    setPaperOff(new Set());
    setPaper({ phase: "review", title: v.title, source: v.source, rows: v.rows, view: v });
    setBubble(null);
    setMood("happy");
    sfx.success();
    const gist = (v.summary || "Done.").split(/(?<=[.!?])\s+/)[0];
    const left = (v.missing ? ` I couldn't finish everything: ${v.missing}.` : v.cant ? ` One part I can't do here: ${v.cant}.` : "") + (v.unchecked ? ` ${v.unchecked}.` : "") + (v.unmatched ? ` ${v.unmatched}` : "");
    const next = v.source === "gdoc" ? "Say accept, or tap any change to keep your original." : "Tap any change to keep your original, then save it as a Google Doc or a Word file.";
    const met = v.requirements.filter((x) => x.met).length;
    const asg = v.assignment && v.requirements.length ? ` I checked it against ${v.assignment.split(" · ")[0]}: ${met} of ${v.requirements.length} requirements met.` : "";
    // they also asked something ("rate it out of 10"): answer that too
    const ans = v.answer ? ` ${v.answer.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ")}` : "";
    await say(`${gist}${ans}${left}${asg} ${next}`);
    setBubble(null);
  };
  const startEdit = async (text: string, docId?: string) => {
    if (!docId && atAevos() && (await changePasted(text))) return;
    if (!docId && (await heldBack("write", text))) return;
    // a whole paper pasted in (Home base, or the chat): work on that text
    const pasted = splitPasted(text);
    if (pasted) return void runPaper(() => window.milo.paperEditText(pasted.ask, pasted.body, pasted.title, localStorage.getItem("milo.portal") || ""));
    return void runPaper(
      () => window.milo.paperEdit(text, docId, localStorage.getItem("milo.portal") || ""),
      (docs) => {
        editAsk.current = text;
        setOffer({ seen: "Which paper?", options: docs.map((d) => ({ label: d.title.slice(0, 40) || "Untitled doc", say: `__editdoc:${d.id}` })) });
      }
    );
  };
  const startEditFile = (file: string, ask = "edit my paper") => void runPaper(() => window.milo.paperEditFile(file, ask, localStorage.getItem("milo.portal") || ""));
  const paperAccept = async () => {
    const pp = paperRef.current;
    if (!pp?.view || pp.phase !== "review") return;
    if (pp.source === "text") return void paperExport("google");
    setPaper({ ...pp, phase: "saving" });
    const r = await window.milo.paperApply(pp.view.id, [...paperOff]).catch(() => ({ ok: false as const, text: "Google wouldn't take the changes. Try again." }));
    if (!r.ok) {
      setPaper({ ...pp, phase: "review" });
      await say(r.text);
      return setBubble(null);
    }
    setPaper(null);
    sfx.success();
    setMood("celebrating");
    await say(`Done. ${r.n} change${r.n === 1 ? " is" : "s are"} in your doc${r.missed ? ` (${r.missed} spot${r.missed === 1 ? "" : "s"} had changed, so I left ${r.missed === 1 ? "it" : "them"})` : ""}. Say undo to take it all back.`);
    setBubble(null);
  };
  const paperExport = async (to: "google" | "word" | "copy") => {
    const pp = paperRef.current;
    if (!pp?.view) return;
    setPaper({ ...pp, phase: "saving" });
    const r = await window.milo.paperExport(pp.view.id, [...paperOff], to).catch(() => ({ ok: false, text: "I couldn't save it. Try again." }));
    if (r.ok) setPaper(null);
    else setPaper({ ...pp, phase: "review" });
    if (r.ok) sfx.success();
    await say(r.text);
    setBubble(null);
  };
  const paperToggle = (groups: number[]) =>
    setPaperOff((cur) => {
      const n = new Set(cur);
      const allOff = groups.every((g) => n.has(g));
      for (const g of groups) allOff ? n.delete(g) : n.add(g);
      return n;
    });
  const startCite = async (text: string) => {
    writingStart("Reading your paper…");
    const r = await window.milo.paperCite(text).catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
    writingEnd();
    if (!r.ok) {
      setMood("idle");
      await say(r.text);
      return setBubble(null);
    }
    setBubble(null);
    setMood("happy");
    sfx.success();
    setSources(r);
    await say(`Added ${r.sources.length} real sources in ${r.style}${r.placed ? `, cited ${r.placed} of them where they back up your points` : ""}${r.addedList ? `, and a ${r.style === "APA" ? "References" : "Works Cited"} page at the end` : ""}.`);
    setBubble(null);
  };
  const startCitePage = async (text: string) => {
    setMood("thinking");
    setBubble("Making the citation…");
    const r = await window.milo.citePage(text).catch(() => ({ ok: false as const, text: "I couldn't read that page." }));
    setMood(r.ok ? "happy" : "idle");
    if (r.ok) setMessages((m) => [...m, { role: "assistant", content: r.line }]);
    await say(r.ok ? `Copied the ${r.style} citation. Paste it wherever you need it.` : r.text);
    setBubble(null);
  };
  const startDiscussion = async (text: string, change?: string, previous?: MiloDraft) => {
    // a draft is open and this is a change to it ("make it shorter", "finish the last part"), typed or spoken:
    // rewrite that draft (same class, same topic) instead of starting over. Main still starts fresh if it names
    // another class. Posting is never a change: the student presses Post.
    if (!change && discussion && followsUpDraft(text)) {
      change = text;
      previous = onDraftCard.current ?? discussion.draft;
    }
    if (!change && (await heldBack("write", text))) return;
    if (!portal) return void say("Connect your school's D2L first. Open Aevos, Settings, and add it.").then(() => setBubble(null));
    // a draft that isn't posted is never replaced silently: Milo asks first, and only that yes replaces it
    if (!change && discussion) {
      const ask = await window.milo.convo.draftGuard(text).catch(() => null);
      if (ask) return void say(ask).then(() => setBubble(null));
    }
    if (!change) writingStart("Opening your discussions…");
    else {
      writingOn.current = true;
      setWritingBusy(true);
    }
    const load = loadRun.current;
    const r = await window.milo.discussionDraft({ portal, ask: text, change, previous, name: name || undefined }).catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
    writingEnd();
    if (load !== loadRun.current) return; // stopped
    if (!r.ok) {
      setMood("idle");
      await say(r.text);
      return setBubble(null);
    }
    setBubble(null);
    setMood("happy");
    onDraftCard.current = r.draft;
    setDiscussion({ ...r });
    if (change) return;
    await say(draftLine(r));
    if (r.classNote) await say(r.classNote); // he guessed the class from the page or the last one talked about
    setBubble(null);
  };
  const postDiscussion = async (d: MiloDraft) => {
    setWritingBusy(true);
    setBubble("Posting to D2L…");
    const r = await window.milo.discussionPost({ subject: d.subject, body: d.body, replies: d.replies.map((x) => ({ parentId: x.parentId, to: x.to, body: x.body })) }).catch(() => ({ ok: false, text: "I couldn't post it." }) as { ok: boolean; posted?: number; text?: string; failed?: string[] });
    setWritingBusy(false);
    if (r.ok) {
      setDiscussion(null);
      setMood("celebrating");
      sfx.success();
      const p = r.posted ?? 1;
      const what = d.body.trim() ? `Posted${p > 1 ? ` with ${p - 1} repl${p > 2 ? "ies" : "y"}` : ""}` : `Posted ${p === 1 ? "your reply" : `${p} replies`}`;
      const miss = r.failed?.length ? ` The reply to ${r.failed[0].split(" ")[0]} didn't go through.` : "";
      await say(`${what}.${miss} Say undo if you want it back.`);
    } else await say(r.text || "I couldn't post it.");
    setBubble(null);
  };
  /** "What's my grade in stats", "did I turn in the lab", "when's my next quiz": one answer from real D2L data. */
  const askClasses = async (text: string, spoken = true) => {
    if (!portal) return void say("Connect your school's D2L first. Open Aevos, Settings, and add it.").then(() => setBubble(null));
    hush();
    setChatOpen(false);
    closeWriting();
    setMood("looking");
    setBubble("Checking D2L…");
    const load = loadRun.current;
    const r = await window.milo.classesAsk({ ask: text, portal }).catch(() => ({ ok: false as const, text: "I couldn't reach D2L just now." }));
    if (load !== loadRun.current) return; // stopped
    if (!r.ok) {
      setMood("idle");
      await say(r.text);
      setBubble(null);
      if ("signin" in r && r.signin) void fixD2l();
      return;
    }
    setMood("happy");
    if (r.rows.length || r.url) setClasses(r);
    if (spoken) setMessages((m) => [...m, { role: "assistant", content: r.answer }]);
    // what it needs doing next
    if (r.action.kind === "discussion") {
      await say(r.answer);
      return void startDiscussion(`${text} ${r.action.course}`.trim());
    }
    if (r.action.kind === "quiz_prep") {
      await say(r.answer);
      return void startQuizPrep(r.action.course, r.action.quiz);
    }
    await say(r.answer);
    setBubble(null);
  };
  /** A practice quiz built from the D2L files the real quiz covers. */
  const startQuizPrep = async (course: string, quiz: string) => {
    if (!portal) return void startExam("quiz", course);
    closeOthers();
    setTool(null);
    setQuiz(null);
    hover(false);
    setMood("thinking");
    setBubble(`Finding what ${quiz || "your quiz"} covers…`);
    const load = loadRun.current;
    const r = await window.milo.quizPrep({ portal, course, quiz }).catch(() => ({ ok: false as const, text: "I couldn't reach D2L just now." }));
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    if (!r.ok || !r.questions.length) {
      setMood("idle");
      await say(r.ok ? "I couldn't write that one. Try again?" : r.text);
      return setBubble(null);
    }
    bb("quiz_prep_made", { course: r.course, quiz: r.quiz, questions: r.questions.length, files: r.used.length });
    setRpSize("half");
    setMood("happy");
    setQuiz({ id: Date.now(), topic: r.topic, questions: r.questions, focus: `practice for ${r.quiz || "your quiz"}` });
    await say(`Here's a practice quiz for ${r.quiz || r.course}${r.used.length ? `, from ${r.used.length === 1 ? `“${r.used[0]}”` : `${r.used.length} of your class files`}` : ""}. ${r.questions.length} questions.`);
    setBubble(null);
  };
  const startReading = async (text: string, path?: string) => {
    writingStart(path ? "Reading it…" : "Getting the reading…");
    const load = loadRun.current;
    const r = await window.milo.readThis({ path, ask: text, portal: portal || undefined }).catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
    writingEnd();
    if (load !== loadRun.current) return; // stopped (what he had made is in their notes)
    if (!r.ok) {
      setMood("idle");
      await say(r.text);
      return setBubble(null);
    }
    setBubble(null);
    setMood("celebrating");
    sfx.success();
    const quizQs = r.quiz.map((q) => ({ q: q.q, choices: q.choices, correct: q.correct, explain: q.why }));
    setOffer({
      seen: `${r.title}${r.pages ? ` · ${r.pages} pages` : ""}`,
      options: [
        ...(quizQs.length ? [{ label: "Quiz me now", say: "__readquiz" }] : []),
        { label: "Open my notes", say: "open your notes" },
        ...(r.cards ? [{ label: `${r.cards} flashcards`, say: `open my ${r.course || ""} flashcards`.replace(/\s+/g, " ") }] : []),
      ],
    });
    readQuiz.current = quizQs.length ? { topic: r.title, questions: quizQs } : null;
    await say(`Done. ${r.terms} key terms, ${r.cards} flashcards${r.alerts ? `, and ${r.alerts} things that look like test material` : ""}. Saved to your ${r.course || "General"} notes.${r.missed ? ` I couldn't read pages ${r.missed}, so nothing from them is in there.` : ""}${r.free ? ` I had read this one before. ${FREE}` : ""} Want a quick quiz?`);
    setBubble(null);
  };
  const readQuiz = useRef<{ topic: string; questions: QuizQ[] } | null>(null);
  useEffect(
    () =>
      window.milo.onPaperProgress((p) => {
        if (p.stage === "done" || p.stage === "error") return;
        setBubble(p.text);
        setMood("thinking");
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  /** "Listen to my stats lecture": record quietly (saved every 2 minutes), notes after class. */
  const startLecture = async (said: string, confirmed = false) => {
    if (recRef.current) {
      say("I'm already listening to class.", { loud: true }).then(() => setBubble(null));
      return;
    }
    let first = true;
    try {
      first = localStorage.getItem("milo.lectureNotice") !== "1";
      localStorage.setItem("milo.lectureNotice", "1");
    } catch {
      /* ignore */
    }
    const m = await window.milo.lecture.start(said, confirmed);
    if (m.blocked === "ask") {
      setLecAsk({ said, course: m.course, classId: m.classId ?? null });
      say(`Quick check before I listen${m.course ? ` to ${m.course}` : ""}: does this class allow recording?`).then(() => setBubble(null));
      return;
    }
    if (m.blocked) {
      say(
        m.blocked === "paused"
          ? "I'm paused, so I'm not listening. Turn me back on in Aevos first."
          : `You turned off recording for ${m.course}, so I won't listen in this class. You can change that in Aevos, Settings.`
      ).then(() => setBubble(null));
      return;
    }
    const rec = new LectureRecorder(
      m.id,
      // not kept (a full disk): said once on the class pill, and taken back if a later piece is saved
      (id, n, wav) => {
        const said = (kept: boolean) => recRef.current && setLectureWarn((w) => (kept ? (w === CANT_SAVE ? null : w) : CANT_SAVE));
        void window.milo.lecture.chunk(id, n, wav).then(said, () => said(false));
      },
      (rms) => setLectureLevel(rms)
    );
    try {
      await rec.start();
    } catch (e) {
      bb("lecture_mic_failed", { error: (e as Error).message });
      await window.milo.lecture.stop().catch(() => null);
      say("I can't use the microphone. Turn on the mic for me in System Settings, Privacy and Security.", { loud: true }).then(() => setBubble(null));
      return;
    }
    recRef.current = rec;
    setLecture(m);
    setLectureWarn(null);
    bb("lecture_start", { course: !!m.course });
    await say(
      `Got it. I'm listening${m.course ? ` to ${m.course}` : ""}. I'll stay quiet and make your notes when class is over. Say “class is over” or tap stop.${first ? " Heads up: check that your professor allows recording." : ""}`,
      { loud: true }
    );
    setBubble(null);
    // from here on: quiet, and no wake-word listening (the professor isn't talking to Milo)
    inClassRef.current = true;
    window.milo.home.echo("lecture", { on: true, course: m.course, startedAt: m.startedAt });
    earsBeforeClass.current = (ears.current?.mode as "always" | "off" | "once") ?? "off";
    if (ears.current?.mode === "always") await ears.current.setMode("off");
  };
  // "Not in this class": stop now and delete everything recorded. No notes. Milo remembers the class.
  /** "Milo, handle this": look, then offer 2-3 things instead of guessing. Tapping one runs it like a command. */
  /** "Teach it, or do it?" at once, the box when the locate call lands, then the lesson once they choose. */
  const askTeachOrDo = async (said: string, num: string, ticket: number) => {
    const line = TEACH_OR_DO;
    bb("homework_opening", { problem: num, quick: true });
    opening.current.set(said, line, Date.now(), ticket);
    const pick = (m: MiloMode) => () => {
      opening.current.clear();
      setMode(m);
      void lookRef.current(m, said, null, false);
    };
    setOffer({ seen: "", options: [{ label: "Teach it", say: "", run: pick("teach") }, { label: "Do it and show my work", say: "", run: pick("do") }] });
    setMood("pointing");
    const asked = say(line);
    const run = runId.current;
    const r = await window.milo.lookPrepare(said).catch(() => ({ ok: false as const }));
    if (run !== runId.current) return; // they answered (the lesson took it from here) or asked something else
    if (r.ok) {
      setBox(r.box);
      sw.mark("box_shown");
      progress.current.answered();
      const shown = r.box;
      window.setTimeout(() => setBox((b) => (b === shown && !lessonRef.current ? null : b)), OPENING_WAIT_MS); // unanswered: the box goes
      await asked;
      // (not while a wake waits for whisper or the student is answering "teach it or do it?": it would mute the mic)
      if (run === runId.current && opening.current.pending(Date.now())) {
        if (canInterject()) await say(`That's problem ${r.label || num}.`);
        else bb("problem_line_skipped", { why: "wake_or_talking" });
      }
    } else await asked;
    if (run !== runId.current) return;
    setBubble(null);
    if (ears.current?.mode === "always") listen();
  };
  const handleThis = async (said: string) => {
    setMenu(false);
    setChatOpen(false);
    setOffer(null);
    const ticket = opening.current.ticket();
    // "Look at problem 37" (a problem by its number, no teach / do): the question right away, no screen call for
    // it. The picture and the small locate call run meanwhile; the box goes up when they land, with the number.
    // The lesson (the expensive call) starts only once they answer (src/main/main.ts milo:look-prepare).
    const num = said.match(/\b(?:problem|question|number|exercise|#|q)\s*#?\s*(\d{1,3}[a-z]?)\b/i)?.[1];
    if (num) return void askTeachOrDo(said, num, ticket);
    setMood("looking");
    say("Let me look.").then(() => undefined);
    // Find the problem WHILE he works out what's on screen (not after the student answers "teach it"): the box goes
    // up with his question, and the lesson starts from a problem already found. Not homework: thrown away.
    const run0 = runId.current, load = loadRun.current;
    // (not for a dropped file or a link: those are never a problem on screen)
    const prepP = said && !/\bfile\b\s*:|https?:\/\//i.test(said) && window.milo.lookPrepare ? window.milo.lookPrepare(said).catch(() => ({ ok: false as const })) : null;
    const r = await window.milo.suggest(said || "handle this").catch(() => ({ ok: false as const, text: "" }));
    if (load !== loadRun.current) return void window.milo.lookPrepareDrop?.(); // stopped
    setMood("idle");
    if (prepP && !(r.ok && helpOpening(r).kind === "homework")) {
      window.milo.lookPrepareDrop?.();
      bb("cost_extra_call", { why: "locate_unused" });
    }
    if (!r.ok && (r as { asked?: boolean }).asked) return; // "Which one?" buttons are up
    if (!r.ok && (r as { theirs?: boolean }).theirs) return theirsAlone((r as { text?: string }).text, () => void handleThis(said));
    // couldn't see the screen (permission, paused): say so. Anything else (the AI stumbled): still offer the basics.
    if (!r.ok && /screen|paused|permission|privacy/i.test(r.text || "")) {
      say(r.text).then(() => setBubble(null));
      return;
    }
    if (!r.ok) {
      bb("suggest_fallback", { why: (r.text || "").slice(0, 80) });
      setOffer({ seen: "", options: [{ label: "Explain this", say: "explain this" }, { label: "Quiz me on this", say: "quiz me on this" }, { label: "Start this", say: "start this" }] });
      say("Here's what I can do with this.").then(() => setBubble(null));
      return;
    }
    const open = helpOpening(r);
    if (open.kind === "homework") {
      // homework on screen and no "teach" / "do" in the ask: one line, two choices, then he waits
      bb("homework_opening", { problem: r.problem ?? "", parts: r.parts?.length ?? 0 });
      opening.current.set(said, open.say, Date.now(), ticket);
      const pick = (m: MiloMode) => () => {
        opening.current.clear();
        setMode(m);
        void lookRef.current(m, said, null, false);
      };
      setOffer({ seen: "", options: [{ label: "Teach it", say: "", run: pick("teach") }, { label: "Do it and show my work", say: "", run: pick("do") }] });
      // the box, as soon as the problem is found (usually before he finishes the question)
      void prepP?.then((p) => {
        // the early check wasn't sure which window (he didn't ask, and won't now): the lesson takes a fresh look
        if (run0 !== runId.current) return; // (something newer is running: its own early look is not ours to drop)
        if (!p.ok && (p as { which?: boolean }).which) return void window.milo.lookPrepareDrop?.();
        if (!p.ok || !opening.current.pending(Date.now()) || lessonRef.current) return;
        setBox(p.box);
        sw.mark("box_shown");
        const shown = p.box;
        window.setTimeout(() => setBox((b) => (b === shown && !lessonRef.current ? null : b)), OPENING_WAIT_MS); // unanswered: the box goes
      });
      await say(open.say);
      setBubble(null);
      if (ears.current?.mode === "always") listen();
      return;
    }
    if (open.kind === "ask") {
      // nothing found on screen: never silence, never a guess. He asks which problem and listens.
      bb("help_nothing_found", { seen: (r.seen || "").slice(0, 60) });
      await say(open.say);
      setBubble(null);
      if (ears.current?.mode === "always") listen();
      return;
    }
    setBubble(null);
    setOffer({ seen: r.seen, options: r.options });
    bb("offer_shown", { n: r.options.length });
    say(`${r.seen ? `${r.seen} ` : ""}Want me to ${r.options[0].label.toLowerCase()}?`).then(() => setBubble(null));
  };
  const pickOffer = (o: { label: string; say: string; run?: () => void }) => {
    if (o.run) {
      setOffer(null);
      hover(false);
      bb("offer_pick", { label: o.label });
      return o.run();
    }
    // "Which one?" buttons: remember that part of the screen, then do what they asked
    const area = o.say.match(/^__area:(\d+):(.*)$/s);
    if (area) {
      chipsRef.current = null;
      setOffer(null);
      hover(false);
      const t = targetOpts.current[Number(area[1])];
      bb("area_pick_chip", { label: o.label });
      if (t)
        void window.milo.areaSet(t.box).then(() => {
          setAreaFlash({ box: t.box, label: t.label, id: Date.now() });
          routeRef.current(area[2], false);
        });
      return;
    }
    if (o.say.startsWith("__editdoc:")) {
      chipsRef.current = null;
      setOffer(null);
      void startEdit(editAsk.current || "edit my paper", o.say.slice("__editdoc:".length));
      return;
    }
    if (o.say === "__readquiz" && readQuiz.current) {
      chipsRef.current = null;
      setOffer(null);
      const q = readQuiz.current;
      setRpSize("half");
      setQuiz({ id: Date.now(), topic: q.topic, questions: q.questions, focus: q.topic });
      return;
    }
    if (o.say.startsWith("__readfile")) {
      chipsRef.current = null;
      setOffer(null);
      const p = droppedPath.current;
      if (p) void startReading(o.say === "__readfile_quiz" ? "make notes and a quiz" : "make notes", p);
      return;
    }
    if (o.say === "__editfile") {
      chipsRef.current = null;
      setOffer(null);
      const p = droppedPath.current;
      if (p) startEditFile(p);
      return;
    }
    if (o.say === "__openfile") {
      chipsRef.current = null;
      setOffer(null);
      const p = droppedPath.current;
      if (p) void window.milo.openDropped({ path: p }).then((r) => r.ok && window.setTimeout(() => void handleThis("handle this file"), 1800));
      return;
    }
    if (o.say.startsWith("__pick:")) {
      chipsRef.current = null;
      setOffer(null);
      setPicking({ then: o.say.slice(7) || undefined });
      return;
    }
    chipsRef.current = null; // before routing: the chosen command must never be read as picking a button again
    setOffer(null);
    hover(false);
    bb("offer_picked", { label: o.label });
    routeRef.current(o.say, false);
  };
  /** Something dragged onto the frog: a file, a link, or some text. */
  const onDropToMilo = (e: React.DragEvent) => {
    e.preventDefault();
    const dt = e.dataTransfer;
    const file = dt.files?.[0];
    const url = (dt.getData("text/uri-list") || "").split("\n").find((l) => /^https?:\/\//.test(l.trim()))?.trim();
    const text = dt.getData("text/plain").trim();
    bb("drop", { file: !!file, url: !!url, text: !!text && !url });
    if (file && /\.(pdf|docx?|rtf|odt|txt|md)$/i.test(file.name)) {
      // a reading or a document: offer to turn it into study material (or just open it)
      droppedPath.current = window.milo.pathForFile(file);
      setOffer({
        seen: file.name,
        options: [
          ...(/\.(docx?|rtf|odt|txt|md)$/i.test(file.name) ? [{ label: "Edit this paper", say: "__editfile" }] : []),
          { label: "Notes + quiz", say: "__readfile_quiz" },
          { label: "Explain it", say: "__openfile" },
        ],
      });
      say(/\.(docx?|rtf|odt|txt|md)$/i.test(file.name) ? "Want me to edit it, make notes and a quiz, or explain it? You can also just tell me what to do with it." : "Want notes and a quiz from this, or should I open it and explain it?").then(() => setBubble(null));
      return;
    }
    if (file) {
      const path = window.milo.pathForFile(file);
      say(`Opening ${file.name}.`).then(() => undefined);
      void window.milo.openDropped({ path }).then((r) => {
        if (r.ok) window.setTimeout(() => void handleThis(`handle this file: ${file.name}`), 1800);
        else void say(r.text || "I couldn't open that.").then(() => setBubble(null));
      });
      return;
    }
    if (url) {
      say("Opening it.").then(() => undefined);
      void window.milo.openDropped({ url }).then(() => window.setTimeout(() => void handleThis("handle this link"), 2500));
      return;
    }
    if (text) {
      const t = text.slice(0, 600);
      setOffer({
        seen: `“${t.slice(0, 60)}${t.length > 60 ? "…" : ""}”`,
        options: [
          { label: "Explain it", say: `explain this: ${t}` },
          { label: "Quiz me on it", say: `quiz me on this: ${t}` },
          { label: "Add to my notes", say: `add to my notes: ${t}` },
        ],
      });
      say("Got it. What should I do with it?").then(() => setBubble(null));
    }
  };

  /** The student's answer to "does this class allow recording?" */
  const answerLecAsk = async (allowed: boolean) => {
    const a = lecAsk;
    setLecAsk(null);
    if (!a) return;
    await window.milo.lecture.allow(a.classId, allowed);
    if (allowed) return void startLecture(a.said, true);
    say(`Got it. I won't record${a.course ? ` ${a.course}` : " this class"}. You can change that in Aevos, Settings.`).then(() => setBubble(null));
  };
  const notInThisClass = async () => {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    await rec.stop().catch(() => {});
    inClassRef.current = false;
    window.milo.home.echo("lecture", { on: false });
    setLecture(null);
    setLectureWarn(null);
    if (earsBeforeClass.current === "always") await ears.current?.setMode("always");
    const r = await window.milo.lecture.discard();
    setMood("happy");
    await say(r.remembered ? `Done. I deleted that recording and I won't listen in ${r.course} again. You can change that in Aevos, Settings.` : "Done. I deleted that recording. Nothing was saved.");
    setBubble(null);
  };

  const stopLecture = async () => {
    const rec = recRef.current;
    if (!rec) {
      say("I wasn't listening to a class.").then(() => setBubble(null));
      return;
    }
    recRef.current = null;
    await rec.stop();
    inClassRef.current = false;
    window.milo.home.echo("lecture", { on: false });
    setLecture(null);
    setLectureWarn(null);
    if (earsBeforeClass.current === "always") await ears.current?.setMode("always");
    setMood("thinking");
    setBubble("Making your lecture notes…");
    const r = await window.milo.lecture.stop();
    setMood(r.ok ? "happy" : "thinking");
    if (r.ok) sfx.success();
    await say(
      r.ok
        ? `Your notes on ${r.title} are ready: ${r.minutes} of class, ${r.flashcards} flashcards${r.alerts ? `, and ${r.alerts} thing${r.alerts > 1 ? "s" : ""} the professor flagged for the exam` : ""}. They're in your ${newBaseRef.current ? "Library" : "Notes"}.${r.needsClass ? " Which class was that?" : ""}`
        : r.text
    );
    setBubble(null);
    if (r.ok && r.needsClass && r.lectureId) {
      lectureClassAsk.current = { id: r.lectureId, at: Date.now() };
      waitForAnswer("say the class");
    }
  };
  // In class: every minute, check he can actually hear (quietly, on screen only)
  useEffect(() => {
    if (!lecture) return;
    setClock(Date.now());
    const tick = window.setInterval(() => setClock(Date.now()), 15e3); // the pill's minute counter
    const t = window.setInterval(() => {
      const rec = recRef.current;
      if (rec?.tooQuiet()) {
        setLectureWarn("I can barely hear. Move closer or use AirPods.");
        bb("lecture_quiet", {});
      } else setLectureWarn((w) => (w === CANT_SAVE ? w : null));
    }, 60e3);
    return () => {
      window.clearInterval(t);
      window.clearInterval(tick);
    };
  }, [lecture]);
  const startHomeworkRef = useRef(startHomework);
  startHomeworkRef.current = startHomework;
  const finishPaperRef = useRef<() => Promise<void>>(async () => {});
  // Milo was quit (or crashed, or the Mac slept) partway through a paper: offer to finish it, once, after the greeting
  useEffect(() => {
    const t = setTimeout(async () => {
      const p = await window.milo.assignmentPending().catch(() => null);
      if (!p) return;
      bb("paper_pending_offer", { done: p.done, of: p.of });
      setOffer({
        seen: `${p.name}: ${p.done} of ${p.of} parts written`,
        options: [
          { label: "Finish it", say: "", run: () => (setOffer(null), void finishPaperRef.current()) },
          { label: "Throw it away", say: "", run: () => (setOffer(null), void window.milo.assignmentDiscard().then(() => say("Okay, it's gone.").then(() => setBubble(null)))) },
        ],
      });
      await say(`Last time I was partway through ${p.name}${p.done ? `: ${p.done} of ${p.of} parts are written and saved` : ""}. Want me to finish it?`);
      setBubble(null);
    }, 15000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const doItForMeRef = useRef<(item: { title: string; course: string; due: string }) => Promise<void>>(async () => {});
  const teachFirstRef = useRef<(item: { title: string; course: string; due: string }) => Promise<void>>(async () => {});
  /** Teach the material behind an assignment first (a short lesson + practice), then they can do it. */
  const teachFirst = async (item: { title: string; course: string; due: string }) => {
    bb("assign_teach", { course: item.course });
    let about = "";
    if (portal) {
      setBubble(`Reading ${item.title}…`);
      const a = await window.milo.assignmentOpen({ portal, title: item.title, course: item.course }).catch(() => null);
      if (a?.ok) about = `\nWhat the assignment asks:\n${a.text.slice(0, 1500)}`;
      setBubble(null);
    }
    openKit("study", `teach me what I need to know for "${item.title}"${item.course ? ` in ${item.course}` : ""}${about}`);
  };
  /** Milo works in the student's Chrome, so Chrome has to be signed in to D2L. If a sign-in page is up, wait for
   *  them (up to 5 minutes) instead of giving up. */
  const chromeOnD2l = async (run: number): Promise<boolean> => {
    let told = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 5 * 60e3) {
      await new Promise((ok) => setTimeout(ok, 2000));
      if (run !== hwRun.current) return false;
      const st = await window.milo.chromeD2lState(portal).catch(() => ({ state: "other" as const, url: "" }));
      if (st.state === "d2l") {
        if (told) void say("You're in. Starting now.");
        return true;
      }
      if (st.state === "signin" && !told) {
        told = true;
        bb("chrome_signin_wait", {});
        setMood("idle");
        setBubble("Sign in to D2L in Chrome. I'll start the second you're in.");
        void say("Sign in to D2L in Chrome. I'll start the second you're in.");
      }
      if (st.state === "other" && !told && Date.now() - t0 > 20e3) return true; // can't tell (another window in front): just go
    }
    await say("I'll be here. Say “do it for me” again once you're signed in.");
    setBubble(null);
    return false;
  };
  /** Any assignment, three clear ways: Milo does it, Milo helps them do it, or Milo teaches it first.
   *  Buttons on screen, and they can just say it. They always turn it in themselves. */
  const chooseHow = (item: { title: string; course: string; due: string; kind?: string }, spoken = true, test = onlyTeach(item)) => {
    if (test) item = { ...item, kind: (item as { kind?: string }).kind ?? "quiz" } as typeof item; // (what D2L said goes along: its name alone may not, and "do it" asks first)
    setMood("happy");
    bb("assign_choose", { course: item.course });
    offerRef.current = { item, at: Date.now(), mode: "full" };
    setOffer({
      seen: `${item.title}${item.course ? ` · ${item.course}` : ""}`,
      options: [
        ...(test ? [{ label: "Get me ready", say: "", run: () => ((offerRef.current = null), void teachFirst(item)) }] : []),
        ...(test ? [] : [{ label: "Help me do it", say: "", run: () => ((offerRef.current = null), void startHomework(`${item.title} ${item.course}`.trim(), true, { target: "", here: false }, item)) }]),
        { label: "Do it for me", say: "", run: () => ((offerRef.current = null), void doItForMe(item)) },
        ...(test ? [] : [{ label: "Teach me first", say: "", run: () => ((offerRef.current = null), void teachFirst(item)) }]),
      ],
    });
    if (spoken) void say(test ? `${item.title}: want me to get you ready, or do it?` : `${item.title}: want help doing it, want me to do it, or teach it first?`).then(() => setBubble(null));
  };
  /** "Want to start on X?" The same three ways. */
  const offerStart = async (item: { title: string; course: string; due: string }) => {
    bb("offer_start", { course: item.course });
    chooseHow(item);
    waitForAnswer("“do it”, “help me”, or “teach me”");
  };
  /** Their answer to the offer. Returns true if it was one. */
  const offerAnswer = (text: string): boolean => {
    const o = offerRef.current;
    if (!o || Date.now() - o.at > (o.mode === "full" ? 90e3 : 120e3)) return false;
    const a = parseOfferAnswer(text);
    if (!a || (o.mode === "do_only" && a !== "do" && a !== "do_submit" && a !== "teach")) {
      if (o.mode === "full") offerRef.current = null; // they said something else: drop the offer, do what they said
      return false;
    }
    offerRef.current = null;
    endAnswer(a);
    bb("offer_answer", { answer: a, mode: o.mode });
    if (a === "no") {
      say("No problem. Say “start my homework” whenever you're ready.").then(() => setBubble(null));
    } else if (a === "teach") {
      setOffer(null);
      void teachFirst(o.item);
    } else if (a === "together") {
      setOffer(null);
      void startHomework(`${o.item.title} ${o.item.course}`.trim(), true, { target: "", here: false }, o.item);
    } else {
      setOffer(null);
      void doItForMe(o.item);
    }
    return true;
  };
  /** Milo works through the assignment as a job and stops before turning it in: graded work is always the
   *  student's click (the job engine and the browser both hold that button, even if they say "and submit it"). */
  /** The instructions say "see the syllabus" and D2L won't give it: ask for the file (once per class), then go on. */
  const askForSyllabus = async (course: string, then: () => void, without?: () => void) => {
    setMood("idle");
    bb("syllabus_ask", { course });
    setOffer({
      seen: `The instructions are in your ${course} syllabus`,
      options: [
        ...(without ? [{ label: "Go without it", say: "", run: () => (setOffer(null), bb("syllabus_skip", { course }), without()) }] : []),
        {
          label: "Choose syllabus file",
          say: "",
          run: () =>
            void window.milo.syllabusPick().then(async (r) => {
              if (!r.ok) return void (r.text && say(r.text).then(() => setBubble(null)));
              await say(r.text);
              then();
            }),
        },
      ],
    });
    await say(`The instructions say to follow your ${course} syllabus, and I can't open it from D2L. Pick the syllabus file and I'll follow it exactly.${without ? " No syllabus? I can go from the instructions alone and flag what to check." : ""}`);
    setBubble(null);
  };
  /** Write the assignment to its spec with the student's answers, in a Google Doc they watch fill in. */
  /** Write it to the spec, with the panel showing every part as it's written. */
  const writeAssignment = async (run: number, answers: Record<string, string | string[]>) => {
    setAsking(null);
    lastAnswers.current = answers;
    setWork((w) => (w ? { ...w, phase: "writing", text: "Finding research and writing each part, three at a time…", parts: w.spec?.parts.map((p) => ({ heading: p.heading, target: p.words, words: 0, status: "waiting" as const })) } : w));
    setMood("writing");
    void say("Writing it now. Your Google Doc opens in a few seconds.");
    const w = await window.milo.assignmentWrite(name || undefined, answers).catch(() => ({ ok: false, text: "Something went wrong writing it. Try again." }) as MiloWriteResult);
    if (run !== hwRun.current) return;
    await afterWrite(w);
  };
  type MiloWriteResult = Awaited<ReturnType<typeof window.milo.assignmentWrite>>;
  /** Show how writing went. Stopped, cut off, or Google signed out: the work is saved, and finishing is one tap. */
  const afterWrite = async (w: MiloWriteResult) => {
    setWork((x) => (x ? { ...x, phase: "done", ok: w.ok, text: w.text, url: w.url, checks: w.checks } : x));
    setMood(w.ok ? "happy" : "idle");
    if (w.ok) sfx.success();
    bb("write_result", { ok: w.ok, stopped: !!w.stopped, connect: !!w.connect, resumable: !!w.resumable });
    if (w.connect) setOffer({ seen: "Google needs you to sign in", options: [{ label: "Connect Google", say: "", run: () => void connectThen(() => void (w.resumable ? finishPaper() : lastItem.current ? doItForMe(lastItem.current) : undefined)) }] });
    else if (w.noRoom) setOffer({ seen: "Your answers are saved", options: [{ label: "Try again", say: "", run: () => (setOffer(null), void finishPaper()) }] });
    else if (w.resumable) setOffer({ seen: "Your paper is saved", options: [{ label: "Finish it now", say: "", run: () => (setOffer(null), void finishPaper()) }] });
    await say(w.text);
    setBubble(null);
  };
  /** Google sign-in, then carry on with what the student was doing (never "say it again"). */
  const connectThen = async (next: () => void) => {
    setOffer(null);
    setMood("thinking");
    void say("Sign in with Google in your browser. I'll keep going the second you're connected.");
    const r = await window.milo.google.connect().catch(() => ({ ok: false, text: "Google sign-in didn't open. Try again." }));
    bb("google_connect_then", { ok: r.ok });
    if (!r.ok) {
      await say(r.text);
      return setBubble(null);
    }
    next();
  };
  /** A paper that was stopped, cut off by a quit or crash, or waiting on Google: finish it, writing only what's left. */
  const finishPaper = async () => {
    const p = await window.milo.assignmentPending().catch(() => null);
    if (!p) {
      const next = upcoming(radarRef.current, Date.now(), 14).find((x) => !theirTest(x) && /\b(?:essay|paper|draft|report|reflection|writ\w+|journal|response|analysis)\b/i.test(x.title));
      setOffer({
        seen: "",
        options: [
          { label: "The one I have open", say: "", run: () => void startEdit("finish my paper") },
          ...(next ? [{ label: next.title.slice(0, 40), say: "", run: () => chooseHow({ title: next.title, course: next.course, due: next.due }) }] : []),
        ],
      });
      await say(`I'm not partway through a paper. Want me to work on the one you have open${next ? `, or start ${next.title}` : ""}?`);
      return setBubble(null);
    }
    const run = ++hwRun.current;
    closePlan();
    setAsking(null);
    setWork({ phase: "writing", name: p.name, course: p.course, run, text: p.done ? `Picking up where I left off: ${p.done} of ${p.of} parts are already written.` : "Picking up where I left off…" });
    setMood("writing");
    void say(p.done ? `Finishing ${p.name}. ${p.done} of ${p.of} parts are already done, so I'll just write the rest.` : `Finishing ${p.name}.`);
    const w = await window.milo.assignmentResume().catch(() => ({ ok: false, text: "Something went wrong. Try again." }) as MiloWriteResult);
    if (run !== hwRun.current) return;
    await afterWrite(w);
  };
  finishPaperRef.current = finishPaper;
  /** D2L signed out mid-start: sign in, and the same assignment picks right back up (no saying it again). */
  const afterD2lSignIn = (next: () => void) => {
    let done = false;
    const off = window.milo.home.onD2lState((st) => {
      if (!st.ok || done) return;
      done = true;
      off();
      bb("d2l_resume_after_signin", {});
      next();
    });
    setTimeout(() => !done && ((done = true), off()), 10 * 60e3);
  };
  const doItForMe = async (item: { title: string; course: string; due: string }, opt: { noSyllabus?: boolean; chosen?: "writing" | "problems" | "other" } = {}) => {
    if (onlyTeach(item) && !takesWord(item)) return theirsAlone(IS_IT_REAL, () => void doItForMe(item, opt), item); // (it looks like a real test: he asks)
    if (await heldBack("write", `${item.course} ${item.title}`)) return; // only if they turned on "follow my syllabus AI rules" for this class
    if (!portal) return void say("Connect your school's D2L first, then I can read the assignment. Open Aevos, Settings, and add it.").then(() => setBubble(null));
    const run = ++hwRun.current;
    closePlan();
    hush();
    setAsking(null);
    lastItem.current = item;
    setMood("looking");
    setWork({ phase: "reading", name: item.title, course: item.course, run, text: "Reading the assignment, its files and your syllabus…" });
    void say(`On it. Reading ${item.title}.`);
    // Read it, know what kind of work it is, and use the tool made for that. Never clicking around websites.
    const r = await window.milo.assignmentRoute({ portal, title: item.title, course: item.course, show: !opt.chosen, noSyllabus: opt.noSyllabus, chosen: opt.chosen }).catch(() => null);
    if (run !== hwRun.current) return;
    if (r && !r.ok && r.signin) {
      setWork(null);
      setMood("idle");
      afterD2lSignIn(() => void doItForMe(item, opt));
      void fixD2l();
      await say(`Your D2L sign-in ran out. Sign in and I'll start ${item.title} right away.`);
      return setBubble(null);
    }
    if (!r || !r.ok) {
      setWork(null);
      setMood("idle");
      await say(r?.text || "I couldn't reach D2L just now. Try again in a second.");
      return setBubble(null);
    }
    bb("do_route", { route: r.route, course: r.course, need: r.need ?? null, spec: !!r.spec });
    if (r.need === "syllabus") {
      setWork(null);
      return void askForSyllabus(r.course, () => void doItForMe(item), () => void doItForMe(item, { noSyllabus: true }));
    }
    // Not sure what kind of work it is (the two reads differed or didn't come back): ask, never guess. Their tap carries
    // on exactly as that kind would have.
    if (r.route === "ask") {
      const kinds = askOrder(r.ask);
      const question = askQuestion(kinds);
      setWork(null);
      setMood("happy");
      bb("do_ask_kind", { ask: kinds.join(",") });
      // (no "best" chip: the first choice is only first, never a nudge)
      setOffer({
        seen: question,
        options: kinds.map((k) => ({ label: k === "other" ? "Something else" : k === "writing" ? "Writing" : "Problems", say: "", plain: true, run: () => (setOffer(null), void doItForMe(item, { ...opt, chosen: k })) })),
      });
      await say(askLine(r.name, kinds));
      return setBubble(null);
    }
    // it goes in Google Docs: connect first, before the student fills anything in, then carry straight on
    if (r.route === "writing" || r.route === "problems") {
      const g = await window.milo.google.status().catch(() => null);
      if (run !== hwRun.current) return;
      if (g && !g.connected) {
        setWork(null);
        setMood("idle");
        bb("do_needs_google", { route: r.route });
        setOffer({ seen: "I write it in your Google Docs", options: [{ label: "Connect Google", say: "", run: () => void connectThen(() => void doItForMe(item, opt)) }] });
        await say("I write it in your Google Docs, so connect Google first. Tap Connect Google and I'll start the second you're in.");
        return setBubble(null);
      }
    }
    if (r.route === "writing" && r.spec) {
      setWork({ phase: "form", name: r.name, course: r.course, run, spec: r.spec, text: "" });
      if (r.spec.questions.length || r.spec.choices.length) {
        setMood("happy");
        setAsking({ name: r.name, spec: r.spec, run });
        await say(`Got the instructions${r.spec.usedSyllabus ? " from your syllabus" : ""}: ${r.spec.parts.length} parts, about ${r.spec.totalWords.toLocaleString()} words. ${r.spec.questions.length ? "It needs your real experiences, so fill in what you can and hit Write it." : "Pick your topics, or just hit Write it."}`);
        return setBubble(null);
      }
      return void writeAssignment(run, {});
    }
    if (r.route === "writing" || r.route === "problems") {
      setWork({ phase: "writing", name: r.name, course: r.course, run, text: r.route === "writing" ? "Writing it in a Google Doc…" : "Working out every answer, with the work shown…" });
      setMood(r.route === "writing" ? "writing" : "thinking");
      void say(r.route === "writing" ? "It's a writing assignment. Writing it now." : "It's a problem set. Working out every answer, with the work shown.");
      const fail = { ok: false, text: "Something went wrong. Try again." } as MiloWriteResult;
      const w: MiloWriteResult = r.route === "writing" ? await window.milo.assignmentWrite(name || undefined).catch(() => fail) : await window.milo.assignmentSolve(portal).catch(() => fail);
      if (run !== hwRun.current) return;
      return void afterWrite(w);
    }
    if (r.route === "discussion") {
      setWork(null);
      return void startDiscussion(`${r.course} ${r.name}`);
    }
    if (r.route === "quiz") {
      setWork(null);
      // (D2L says it is a quiz: he asks, unless its name says homework or practice, or they told him already)
      if (theirTest({ title: r.name || item.title, quiz: true }) && !takesWord(item)) return theirsAlone(IS_IT_REAL, () => void doItForMe(item, opt), item);
      setMood("happy");
      await say(`${r.name} is open in Chrome. Start your attempt, then say “fill this in” and I'll answer every question. You submit it.`);
      return setBubble(null);
    }
    // slides, a video, an outside homework site...: Milo says so plainly and offers what he can do well
    const why = /outside/i.test(r.why ?? "") ? "it's done on an outside homework site" : "it isn't written work I can produce directly";
    setWork({ phase: "cant", name: r.name, course: r.course, run, text: `I can't do this one for you: ${why}. I can help you do it step by step, or teach you what it needs first.` });
    setMood("idle");
    await say(`I can't do this one for you, since ${why}. Want me to help you do it, or teach it first?`);
    setBubble(null);
  };
  doItForMeRef.current = doItForMe;
  teachFirstRef.current = teachFirst;
  const resumeHomework = async (text: string) => {
    const sp = findPlan(text);
    if (!sp) {
      await say("No plan saved yet. Say “start my stats homework” and I'll make one.");
      setBubble(null);
      return;
    }
    hush();
    setChatOpen(false);
    showPlan({ ...sp, at: Date.now() });
    sfx.lock();
    await say(`Back to ${sp.plan.title}. ${stepLine(sp, nextStep(sp))}`);
    setBubble(null);
  };
  /** While a plan is up: "next", "what's next", "do this step with me", "skip", "close the plan". */
  const planVoice = (text: string, spoken: boolean): boolean => {
    const sp = gpRef.current;
    if (!sp) return false;
    const v = parsePlanVoice(text, !!lessonRef.current);
    if (!v) return false;
    bb("route_instant", { text, kind: "plan_voice", ...v });
    const idx = v.step ? v.step - 1 : undefined;
    if (v.do === "done") void finishStep(idx);
    else if (v.do === "with_me") stepWithMe(idx, spoken);
    else if (v.do === "skip") skipStep(idx);
    else if (v.do === "undo") undoStep(idx);
    else if (v.do === "next_info") {
      const n = nextStep(sp);
      say(n < 0 ? "Every step's done. Submit it!" : stepLine(sp, n)).then(() => setBubble(null));
    } else {
      closePlan();
      say("Saved. Say “pick up my homework” anytime.").then(() => setBubble(null));
    }
    return true;
  };

  // Sync came through (sign-in, startup, every 5 min, or a change): game plans too, and refresh the open one.
  useEffect(
    () =>
      window.milo.onSyncNow(async () => {
        const n = await syncPlans();
        if (!n || !gpRef.current) return;
        const fresh = loadPlans().find((x) => x.key === gpRef.current?.key);
        if (fresh && fresh.at > gpRef.current.at) {
          gpRef.current = fresh;
          setGp(fresh);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // A new version of Milo downloaded: tell them once, show a small pill. It also installs on its own next quit.
  const [updateReady, setUpdateReady] = useState<string | null>(null);
  useEffect(
    () =>
      window.milo.onUpdateReady((v, refused) => {
        if (refused) {
          setUpdateReady(null); // it doesn't run on this Mac after all: no pill, and he says why
          return void say(refused).then(() => setBubble(null));
        }
        setUpdateReady(v || "new");
        bb("update_ready_shown", { version: v });
        if (!radarBusy.current) say("There's a new version of me. Restart me whenever you're ready, or I'll update next time you quit.").then(() => setBubble(null));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // ---- Deadline radar ---------------------------------------------------------------------------
  // Scans D2L in the background (startup + every 3 h), remembers every assignment, catches NEW and MOVED ones,
  // and warns 3 days out, the day before and the morning of: at a calm moment, with a Start button.
  const [radar, setRadarState] = useState<Radar>(() => {
    try {
      const r = JSON.parse(localStorage.getItem("milo.radar") || "null");
      return r && Array.isArray(r.items) ? { ...r, items: dedupe(r.items) } : emptyRadar();
    } catch {
      return emptyRadar();
    }
  });
  const radarRef = useRef(radar);
  radarRef.current = radar;
  const setRadar = (r: Radar) => {
    radarRef.current = r;
    setRadarState(r);
    try {
      localStorage.setItem("milo.radar", JSON.stringify(r));
    } catch {
      /* ignore */
    }
  };
  /** The dates they typed (here or on their phone) and what they ticked off, put into what he watches. */
  const [ownDates, setOwnDates] = useState(false);
  useEffect(() => {
    const read = () => void window.milo.due.do({ do: "list" }).then(({ said }) => {
      const mine = said.rows.filter((x) => x.typed && !x.done), next = withMine(radarRef.current, mine, said.ticked, Date.now());
      setOwnDates(mine.length > 0);
      if (next !== radarRef.current) setRadar(next);
    }, () => {});
    read();
    return window.milo.due.onChange(read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [radarView, setRadarView] = useState<RadarView | null>(null);
  const radarViewRef = useRef<RadarView | null>(null);
  radarViewRef.current = radarView;
  const [radarScan, setRadarScan] = useState(0); // > 0 while the hidden D2L view is reading
  const radarAfter = useRef<((ok: boolean) => void) | null>(null);
  /** When the page-reading scan (an AI vision read of the D2L page) last started, ok or not: it runs at most once per
   *  PAGE_READ_EVERY_MS, whatever moves lastScan (a sign-in that ran out fails D2L's own read every time). */
  const pageReadAt = useRef(0);
  /** With a portal: when checkAlerts last asked D2L for fresh status before warning (at most once per
   *  DONE_TRUSTED_MS: never a loop of reads when D2L can't say). */
  const alertScanAt = useRef(0);
  /** The spoken "what's due" still waiting on D2L (radar.ts radarAsk): told when the conversation moves on. */
  const radarAskRef = useRef<RadarAskHandle | null>(null);
  /** A spoken ask that main answered with items still pending: waits for main's full list ("milo:d2l-due-later") and
   *  speaks it through that same ask, only if the ask is still live. */
  const radarWaitRef = useRef<((ask: RadarAskHandle) => void) | null>(null);
  /** The morning brief answered with items whose status was still being read (`pending`, never stated as a count): its
   *  card catches up, quietly, when main's full list ("milo:d2l-due-later") lands. */
  const briefLaterRef = useRef(false);
  const [clock, setClock] = useState(() => Date.now());
  const radarBusy = useRef(false); // is now a bad moment to interrupt? (kept fresh every render, below)
  // each source drops what it stops listing in the range it covers (D2L's read: yesterday to 60 days; a feed: all)
  // (a page-reading scan names no source: it never drops anything)
  const ingest = (items: ScanItem[], via?: string, covers?: Covers) => setRadar(mergeScan(radarRef.current, items, Date.now(), via ? { via, covers } : {}));
  /** Read the calendar feed (if connected) into the radar. Resolves true if it worked. */
  const scanFeed = async (): Promise<boolean> => {
    if (!feed) return false;
    const r = await window.milo.feedFetch(feed).catch(() => ({ ok: false, text: "" }));
    if (!r.ok) {
      bb("feed_scan", { ok: false, why: r.text.slice(0, 120) });
      return false;
    }
    const items = parseIcs(r.text);
    bb("feed_scan", { ok: true, items: items.length });
    if (!portal) {
      // no hidden D2L scan to bump the scan count: count this one
      setRadar({ ...mergeScan(radarRef.current, items, Date.now(), { via: "feed", covers: { from: -Infinity, to: Infinity } }) });
    } else {
      // with D2L, lastScan stays the last D2L read: a feed scan never makes the radar look fresh to askRadar's
      // shortcut (or "Checked D2L just now") while D2L itself hasn't been read
      const lastScan = radarRef.current.lastScan;
      setRadar({ ...mergeScan(radarRef.current, items, Date.now(), { via: "feed", covers: { from: -Infinity, to: Infinity } }), lastScan });
    }
    return true;
  };
  /** quick: a spoken ask is waiting (voice). onProgress gets "Checking D2L…" if the read takes a moment; past 3 s it
   *  answers `after(false, "timeout")` at once ("D2L is slow") and the read goes on in main. A function `after` returns
   *  then is called when that same read lands (ok or not). A spoken ask never falls into the page-reading scan: main's
   *  answer goes through askOutcome, and a D2L error is `after(false, "failed")`, a sign-in problem `after(false,
   *  "signin")`. An answer with items whose status D2L is still reading (askOutcome "pending") is never spoken as a
   *  list: it goes in the radar (those items unsure) and `after(false, "pending", n)`; main sends the full list
   *  ("milo:d2l-due-later") when those reads are over. */
  const scanRadar = (after?: (ok: boolean, why?: "timeout" | "failed" | "signin" | "pending", pending?: number) => unknown, quick?: { onProgress?: (t: string) => void; again?: boolean }) => {
    const fed = scanFeed();
    if (portal) {
      // D2L's own calendar data first: every class, about a second, no AI. Only if that fails, the page-reading scan.
      const off = quick?.onProgress ? window.milo.onD2lDueProgress(quick.onProgress) : null;
      void window.milo.d2lDue(portal, quick && !quick.again ? { quick: true } : undefined).then((r) => {
        off?.();
        bb("radar_d2l", r.ok ? { ok: true, items: r.items.length, pending: r.pending ?? 0 } : { ok: false, signin: r.signin, timeout: !!r.timeout });
        const how = askOutcome(r);
        // turn-in status only where D2L just said it; a quiz that only closes (closing) is work D2L read too
        if (r.ok) ingest([...r.items, ...(r.closing ?? [])], "d2l", r.covers ?? { from: 0, to: 0 });
        if (how === "pending" && r.ok) {
          // some items' status is still being read: no count, no list yet; the full list comes on milo:d2l-due-later
          if (after) after(false, "pending", r.pending ?? 0);
          return;
        }
        if (how === "list" && r.ok) {
          if (after) after(true, undefined, 0);
          else checkAlerts();
          return;
        }
        if (how === "slow") {
          const landed = after ? after(false, "timeout") : undefined;
          // the read is still going in main: asking again gets that same read the moment it lands (still a voice ask:
          // never the page-reading scan)
          window.setTimeout(() => scanRadar(typeof landed === "function" ? (landed as (ok: boolean, why?: "timeout" | "failed" | "signin" | "pending", pending?: number) => void) : undefined, quick ? { again: true } : undefined), 1000);
          return;
        }
        if (quick && after) {
          // a spoken ask stays on its own clock: a D2L error ends it now ("I couldn't reach D2L" or the last list)
          after(false, how === "signin" ? "signin" : "failed");
          return;
        }
        // cost: the page read is an AI call. Once per PAGE_READ_EVERY_MS, whether or not it works
        if (Date.now() - pageReadAt.current < PAGE_READ_EVERY_MS) {
          bb("radar_page_skip", { lastMin: Math.round((Date.now() - pageReadAt.current) / 60e3) });
          if (after) after(false, how === "signin" ? "signin" : "failed");
          return;
        }
        pageReadAt.current = Date.now();
        radarAfter.current = after ?? null;
        setRadarScan(Date.now());
      });
      return;
    }
    if (!portal) {
      void fed.then((ok) => (after ? after(ok) : ok && checkAlerts()));
      return;
    }
    if (Date.now() - pageReadAt.current < PAGE_READ_EVERY_MS) {
      if (after) after(false, "failed");
      return;
    }
    pageReadAt.current = Date.now();
    radarAfter.current = after ?? null;
    setRadarScan(Date.now());
  };
  /** "Connect my calendar": take the feed link they just copied, or tell them where to find it. */
  const connectFeed = async () => {
    setMood("thinking");
    const r = await window.milo.feedConnect();
    if (!r.ok) {
      const help = LMS[detectLms(portal)].feedHelp;
      setMood("idle");
      say(r.reason === "no_link" ? `Copy your calendar link first. ${help} Then say connect my calendar.` : `That link didn't work as a calendar feed. ${help}`).then(() => setBubble(null));
      return;
    }
    localStorage.setItem("milo.feed", r.url);
    setFeed(r.url);
    const items = parseIcs(r.text);
    const now = Date.now();
    // with D2L, lastScan stays the last D2L read (as in scanFeed): the calendar never makes D2L's status look fresh
    const lastScan = radarRef.current.lastScan;
    const merged = mergeScan(radarRef.current, items, now);
    setRadar(portal && radarRef.current.scans > 0 ? { ...merged, lastScan } : merged);
    bb("feed_connected", { items: items.length, lms: detectLms(r.url) });
    sfx.success();
    setMood("happy");
    // never the raw feed's count (turned-in work, work whose status is unknown and plain events are all in it): with
    // D2L, no count at all (D2L says what's open); a calendar only, the radar's own line (work only, events left out)
    const week = portal ? "" : ` ${dueLine(radarRef.current, now, 7)}`;
    say(`Connected! I'll warn you before anything's due.${week}`).then(() => setBubble(null));
  };
  const onRadarScan = (st: BriefState) => {
    setRadarScan(0);
    const ok = st.phase === "ready";
    if (ok) ingest(st.items);
    bb("radar_scan", { ok, phase: st.phase, items: ok ? st.items.length : 0, known: radarRef.current.items.length });
    const after = radarAfter.current;
    radarAfter.current = null;
    if (after) after(ok);
    else if (ok) checkAlerts();
  };
  // NEW and MOVED on the card: the same rule as the alerts (never NEW for an item that only came into range)
  const badges = (x: RadarItem, now: number): Warn[] => cardBadges(radarRef.current, x, now);
  /** Warn about what's due, if there's anything to say and it's a calm moment. With a portal, only work D2L read as
   *  not turned in within DONE_TRUSTED_MS is warned about (never from a status read hours ago, never work only the
   *  calendar feed lists): if work D2L lists would be warned about but its status isn't fresh, D2L is read first
   *  (scanRadar: D2L's own data, no AI unless D2L fails, and then at most every PAGE_READ_EVERY_MS) and the warning
   *  comes from what it says (`fresh`: that read's own check, which never starts another). At most one such read per
   *  DONE_TRUSTED_MS. A calendar feed only (no portal): warned in neutral words (alertLine, ON_CALENDAR). */
  const checkAlerts = (force = false, fresh = false) => {
    const now = Date.now();
    setClock(now);
    const h = new Date(now).getHours();
    if (!force && (h < 8 || h >= 23 || radarBusy.current)) return;
    if (portal && !fresh) {
      const oldStatus = pendingAlerts(radarRef.current, now).some((a) => a.item.sources?.d2l != null && doneNow(a.item, now) !== false);
      if (oldStatus && now - alertScanAt.current >= DONE_TRUSTED_MS) {
        alertScanAt.current = now;
        bb("radar_alert_check", {});
        scanRadar(() => void checkAlerts(false, true));
        return;
      }
    }
    // only what fits on the card is marked warned; the rest stay pending for the next check
    const { shown: pa, radar: next } = alertBatch(radarRef.current, now, 5, { portal: !!portal });
    if (!pa.length) return;
    setRadar(next);
    setBrief((b) => (b?.phase === "ready" ? null : b)); // the warning takes the morning card's place
    const open = pa.every((a) => doneNow(a.item, now) === false); // D2L just said not turned in: "Heads up"
    setRadarView({ mode: "alert", rows: pa.map((a) => ({ item: a.item, why: a.why })), title: pa.length > 1 ? `${pa.length} things coming up` : open ? "Heads up" : ON_CALENDAR.replace(/:$/, "") });
    bb("radar_alert", { items: pa.map((a) => ({ title: a.item.title, why: a.why })) });
    if (newBaseRef.current) unasked.current = true; // (nobody asked: shown, never said)
    else sfx.chime();
    setMood("happy");
    say(alertLine(pa, now)).then(() => setBubble(null));
  };
  /** Which list the card shows (so the full list from main, when the rest of the status lands, refreshes it). */
  const radarListDays = useRef<number>(7);
  const showRadarList = (days: number, speak = true, old = false) => {
    const now = Date.now();
    setClock(now);
    radarListDays.current = days;
    // the whole list counts (the card shows the first 8); "tomorrow" is tomorrow only
    const all = listDue(radarRef.current, now, days);
    const rows = all.slice(0, 8).map((item) => ({ item, why: badges(item, now) }));
    // items whose status is still being read (never rows): the card never says "all caught up" while one is unknown.
    // Work only the feed lists (never checked by D2L) is already a row, so it is not counted here again
    const checking = unsureIn(radarRef.current, now, days).length;
    // "and N more": work only, never a calendar event past the card's first 8
    const moreWork = all.slice(rows.length).filter((x) => !isEvent(x)).length;
    // an events-only list is never titled "Due …" (the voice says nothing is due)
    const cardTitle = all.length > 0 && all.every((x) => isEvent(x)) ? (days === 0 ? "On your calendar today" : days === 1 ? "On your calendar tomorrow" : "On your calendar") : days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : days <= 7 ? "Due this week" : "Coming up";
    setRadarView({ mode: "list", rows, more: moreWork, checking, title: cardTitle });
    // the conversation knows what was listed and for which window ("the second one", "how many is that")
    // `checking`: items in range still being checked or never checked by D2L, so the known count is never taken as the
    // whole count. Work only: a calendar event (on the card) is never counted as something due
    const unchecked = uncheckedIn(radarRef.current, now, days);
    const known = all.filter((x) => !isEvent(x) && !unchecked.includes(x));
    window.milo.convo.note({ type: "list", kind: "due", portal, items: known.slice(0, 25).map((x) => ({ title: x.title, course: x.course, due: x.due, kind: x.kind })), total: known.length, checking: checking + unchecked.length, days: Number.isFinite(days) ? days : null });
    if (!speak) return;
    const line = dueLine(radarRef.current, now, days);
    say(old ? `I couldn't reach D2L just now, so this is from my last check. ${line}` : line).then(() => setBubble(null));
  };
  /** "what's due this week": answer instantly from the radar; re-check D2L first only if it's stale. */
  const askRadar = (days: number) => {
    // Fresh enough: answer instantly from what the radar already knows. With D2L, "fresh" is as long as its turn-in
    // status is trusted (DONE_TRUSTED_MS), so the voice list is the same list the brief just read. Never while an item
    // in range is unsure (its status was still being read, pending at the last scan): then D2L is asked.
    const fresh = portal ? DONE_TRUSTED_MS : 3 * 3600e3;
    const unsureNow = portal ? unsureIn(radarRef.current, Date.now(), days).length : 0;
    if (radarRef.current.scans > 0 && Date.now() - radarRef.current.lastScan < fresh && unsureNow === 0) return showRadarList(days);
    if (!portal && !feed) {
      if (radarRef.current.items.length) return showRadarList(days); // a bit old, but better than nothing
      return startBrief(true); // walks them through adding D2L
    }
    setMood("looking");
    setBubble("Checking D2L…");
    // one spoken ask on a fixed clock (radar.ts radarAsk): "D2L is slow" at 3 s, "Still waiting" by 10 s, and by 15 s
    // the last list ("from my last check") or "I couldn't reach D2L right now"; nothing said once the student moves on
    radarAskRef.current?.moved();
    const ask = radarAsk({
      say: (line) => void say(line).then(() => setBubble(null)),
      thinking: (on) => {
        setMood(on ? "thinking" : "idle");
        setBubble(on ? "D2L is slow right now…" : null);
      },
      lastList: () => {
        const now = Date.now();
        if (!radarRef.current.scans || !radarRef.current.items.length) return null;
        showRadarList(days, false);
        return dueLine(radarRef.current, now, days);
      },
    });
    radarAskRef.current = ask;
    radarWaitRef.current = null; // a new ask: an older one's wait for main's full list is over
    const mine = () => radarAskRef.current === ask;
    /** The read landed whole: the card, and the list said (unless the student moved on). */
    const speakList = () => {
      const now = Date.now();
      showRadarList(days, false);
      ask.landed(dueLine(radarRef.current, now, days));
    };
    // never silent: "Checking D2L" out loud within a second if the read takes a moment (once, only while the ask is live)
    const onProgress = () => {
      if (!mine()) return;
      ask.progress();
    };
    scanRadar((ok, why, pending) => {
      if (!mine()) return; // the student moved on: this ask is over
      setBubble(null);
      if (why === "pending") {
        // main answered, but some items' status is still being read: no count, no "Nothing due". The slow line now;
        // main's full list (milo:d2l-due-later) is spoken through this same ask if it lands while the ask is live
        // (the radarAsk clock still ends it by ASK_END_MS with the last list or "I couldn't reach D2L")
        bb("radar_pending", { days, pending: pending ?? 0 });
        ask.slow();
        radarWaitRef.current = (live) => {
          if (live !== ask || !mine()) return;
          speakList();
        };
        return;
      }
      if (why === "timeout") {
        // D2L didn't answer within 3 s: say so (it's slow, not gone); the list the moment that same read lands, or the
        // radarAsk clock ends it (never "all caught up" from a read that didn't finish)
        bb("radar_slow", { days });
        ask.slow();
        return (ok2: boolean, why2?: string, pending2?: number) => {
          if (!mine()) return;
          if (ok2) return speakList();
          if (why2 === "pending") {
            // the re-ask got the list with items still being read: wait for main's full list, as above
            bb("radar_pending", { days, pending: pending2 ?? 0 });
            radarWaitRef.current = (live) => {
              if (live !== ask || !mine()) return;
              speakList();
            };
            return;
          }
          bb("radar_unreachable", { days });
          ask.landed(null); // the last list "from my last check", or "I couldn't reach D2L right now"
        };
      }
      if (ok) return speakList();
      if (why === "failed") {
        // a D2L error: on the ask's clock, now (the last list "from my last check", or "I couldn't reach D2L right now")
        bb("radar_unreachable", { days, fast: true });
        ask.landed(null);
        return;
      }
      ask.moved(); // only a sign-in problem leaves the ask's clock: the fallbacks below speak for themselves
      radarAskRef.current = null;
      if (radarRef.current.scans === 0) return startBrief(true); // probably needs to sign in
      if (!upcoming(radarRef.current, Date.now(), days).length) {
        // Never say "all caught up" when he couldn't actually check.
        bb("radar_unchecked", { days });
        setMood("thinking");
        void fixD2l().then((ok) => ok && askRadar(days)); // never "all caught up" when he couldn't check
        return;
      }
      showRadarList(days, true, true);
    }, portal ? { onProgress } : undefined);
  };
  /** main's full due list, once the status reads a quick ask didn't wait for are over: the radar and the card. */
  const dueLaterRef = useRef<((r: { items: ScanItem[]; covers?: Covers; pending?: number; closing?: ScanItem[] }) => void) | null>(null);
  // never checkAlerts here ("Heads up" during another turn) and never a line of its own: it fills the radar, refreshes
  // the card, and a spoken ask still waiting on it says the full list (radarWaitRef: only while that ask is live)
  dueLaterRef.current = (r) => {
    ingest([...r.items, ...(r.closing ?? [])], "d2l", r.covers ?? { from: 0, to: 0 });
    bb("radar_d2l_later", { items: r.items.length, closing: r.closing?.length ?? 0 });
    if (briefLaterRef.current) {
      // the brief's card catches up (nothing said: the brief already spoke, without a count)
      briefLaterRef.current = false;
      const now = Date.now();
      // this is the full list: anything still pending now was not read ("I couldn't check N more yet")
      const b = morningBrief([...r.items, ...(r.closing ?? [])], now, { pending: r.pending ?? 0, unread: true });
      setBrief((cur) => (cur?.phase === "ready" ? { ...cur, items: briefCard(b, now), spoken: b.spoken, pending: r.pending ?? 0, unread: true } : cur));
    }
    const wait = radarWaitRef.current;
    radarWaitRef.current = null;
    const ask = radarAskRef.current;
    if (wait && ask) wait(ask);
    else if (radarViewRef.current?.mode === "list") showRadarList(radarListDays.current, false);
  };
  useEffect(() => window.milo.onD2lDueLater?.((r) => dueLaterRef.current?.(r)), []);
  const startFromRadar = (x?: RadarItem) => {
    const item = x ?? radarViewRef.current?.rows.find((w) => !isEvent(w.item))?.item ?? upcoming(radarRef.current, Date.now())[0];
    setRadarView(null);
    if (!item) return askRadar(Infinity);
    bb("radar_start", { title: item.title, course: item.course });
    const it = { title: item.title, course: item.course, due: item.due };
    chooseHow(it, true, theirTest(item));
  };
  // Background scans: shortly after startup if the last one is old, then every 3 hours. Warnings checked every minute.
  useEffect(() => {
    if (!portal && !feed) {
      // (only dates they typed: nothing to read, still warned about)
      const t = ownDates ? window.setInterval(() => checkAlerts(), 60e3) : 0;
      return () => window.clearInterval(t);
    }
    // unsure items (status still being read at the last scan) are re-read every 10 min, but only 3 times in a row:
    // then every 30 min, so a status D2L can't give never means a D2L read every 10 min forever
    let unsureReReads = 0;
    const stale = () => {
      const unsure = radarRef.current.items.some((x) => x.unsure != null);
      if (Date.now() - radarRef.current.lastScan > 3 * 3600e3) return true;
      if (!unsure) {
        unsureReReads = 0;
        return false;
      }
      if (unsureReReads >= 3 && Date.now() - radarRef.current.lastScan < 30 * 60e3) return false; // back off
      unsureReReads++;
      return true;
    };
    const first = window.setTimeout(() => stale() && !radarScan && scanRadar(), 90e3);
    const every = window.setInterval(() => stale() && scanRadar(), 10 * 60e3);
    const alerts = window.setInterval(() => checkAlerts(), 60e3);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      window.clearInterval(alerts);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal, feed, ownDates]);

  // During setup Milo stands to the left of the card, so he can talk you through it.
  useEffect(() => {
    if (!setup || newBaseRef.current) return;
    const x = signIn ? 24 : Math.max(16, window.innerWidth / 2 - 260 - 150); // D2L window open on the right: step out of the way
    const t = window.setTimeout(() => newBaseRef.current || moveTo({ x, y: window.innerHeight / 2 - 30 }, "jump"), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setup, signIn]);
  const finishSetup = (brief = true) => {
    try {
      localStorage.setItem("milo.onboarded", "1");
      localStorage.removeItem("milo.setupStep");
      localStorage.setItem("milo.lastBrief", new Date().toDateString());
    } catch {
      /* ignore */
    }
    bb("setup_done", { portal: !!portal, name: !!name });
    setSetup(false);
    hover(false);
    moveTo(home(), "jump");
    firstBrief.current = true;
    if (portal && brief) window.setTimeout(() => startBrief(true), 900); // the first thing he does: tell you what's due, then offer to start
    else firstBrief.current = false;
  };
  /** The first run ended on a choice: he steps out of the setup and does it right away. */
  const afterFirstRun = (choice: FirstRunChoice, item?: { title: string; course: string; due: string }) => {
    try {
      localStorage.setItem("milo.briefItems", "[]");
    } catch {
      /* ignore */
    }
    finishSetup(false);
    window.setTimeout(() => {
      if (choice === "do" && item) void doItForMe(item);
      else if (choice === "help" && item) void startHomework(`${item.title} ${item.course}`.trim(), true, { target: "", here: false }, item);
      else if (choice === "teach" && item) void teachFirst(item);
      else if (choice === "plan") routeRef.current("plan my week", false);
      else if (choice === "screen") routeRef.current("look at my screen", false);
    }, 700);
  };
  /** D2L just connected during the first run: line up classes, the calendar link and the radar, all quietly. */
  const firstRunConnected = (p: string) => {
    void window.milo.classesSync(p).catch(() => null);
    void ensureFeed(p);
    scanRadar(() => {});
  };
  /** The first run sets the school's D2L address without the usual "you're connected" talk. */
  const setPortalQuiet = (url: string) => {
    const u = /^https?:\/\//.test(url) ? url : `https://${url}`;
    setPortal(u);
    try {
      localStorage.setItem("milo.portal", u);
    } catch {
      /* ignore */
    }
  };

  /** "Open chrome, find a worksheet, and complete it": the computer part first, then the screen job on what's open. */
  const runChain = async (steps: Intent[], spoken: boolean, sure: boolean) => {
    // (a chain that ends in the whole sheet, "open chrome, find the worksheet and complete it", fills answers: only
    // from a sure line, checked before any step runs. W2 round 9)
    if (steps.some((st) => st.kind === "sweep") && !sure) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));
    const last = steps[steps.length - 1];
    const what =
      last.kind === "sweep" ? "do the whole thing" : last.kind === "quiz" ? "quiz you on it" : last.kind === "look" ? "work through it" : "take a look";
    setBubble(null);
    const load = loadRun.current;
    await say(`Got it. First I'll find it, then I'll ${what}.`);
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (st.kind === "task") {
        const ok = await runTask(st.task, spoken, true);
        if (!ok) return; // stopped, failed, or waiting on a yes/no: don't charge ahead
        await sleep(1200); // let the page finish drawing before Milo reads it
        if (load !== loadRun.current) return; // stopped
        continue;
      }
      if (st.kind === "sweep") return runSweep();
      if (st.kind === "quiz") return startQuiz(st.focus);
      if (st.kind === "look") {
        setMode(st.mode);
        return look(st.mode, st.request, null, spoken);
      }
      if (st.kind === "checkwork") return checkWorkNow();
      if (st.kind === "watch") return setWatch(st.on);
    }
  };

  // Follow Milo's hands: hop next to whatever he's about to click, show what he's doing.
  useEffect(
    () =>
      window.milo.onTaskStep((st) => {
        // Never repeat the same line back to back; it sounds glitchy.
        const norm = st.say.toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
        if (norm && norm !== lastStepSay.current) {
          lastStepSay.current = norm;
          setBubble(st.say); // shown, not spoken: saves voice credits and keeps tasks quick
        }
        if (st.action === "typing" || st.action === "type") {
          // Step aside so the text he's typing isn't hidden behind him:
          // go to the screen edge farther from where he clicked.
          const p = lastStepPoint.current;
          const W = window.innerWidth;
          const x = p && p.x < W / 2 ? W - MILO_W - 20 : 20;
          const y = clamp((p?.y ?? window.innerHeight / 2) - MILO_H / 2, MARGIN, window.innerHeight - MILO_H - 8);
          lastStepPoint.current = null;
          moveTo({ x, y }, "jump").then(() => {
            setFacing(x > W / 2 ? "left" : "right");
            setMood("writing");
          });
        }
        if (st.point && lastStepPoint.current && Math.hypot(st.point.x - lastStepPoint.current.x, st.point.y - lastStepPoint.current.y) < 30) {
          setMood("pointing"); // already standing there
        } else if (st.point) {
          lastStepPoint.current = st.point;
          // Stand just to the left of the spot (or right if no room) so he never covers it.
          const left = st.point.x - MILO_W - 18;
          const x = left > MARGIN ? left : st.point.x + 18;
          moveTo({ x, y: st.point.y - MILO_H * 0.6 }, "jump").then(() => {
            setFacing(x < st.point!.x ? "right" : "left");
            setMood("pointing");
          });
        } else if (st.action === "open_app" || st.action === "open_url") {
          setMood("jumping");
        }
      }),
    [moveTo]
  );

  // ---- Worksheet Sweep: every question, solved and filled in --------------------------
  /** Fill in or just show, switchable mid-worksheet from the progress bar. */
  const sweepFill = useRef(true);
  /** `orElse`: only when the homework is a file of the class; without one, that happens instead. */
  const runSweep = async (fillOverride?: boolean, fromTop = false, orElse?: () => void) => {
    if (await heldBack("fill", "")) return;
    const began = ++runId.current;
    setBusy(false); // (as in runTask)
    problemQ.current = null; // a worksheet run ends any set of problems in progress
    hush();
    setChatOpen(false);
    setLesson(null);
    setBox(null);
    setResearchQ(null);
    hover(false);
    sweepStop.current = false;
    const mine = ++sweepRun.current;
    window.milo.sweepDrop(); // (nothing of a run before this one is sent any more)
    sweepLive.current = true;
    /** `how` it went, for the server (a run that failed is given back). Nothing said: it was stopped. */
    const over = (how?: "done" | "failed") => {
      if (mine !== sweepRun.current) return;
      sweepLive.current = false;
      window.milo.sweepDrop(undefined, how); // (the run's window is forgotten with it)
    };
    let fits = 0; // not enough left this month for all of it: he offers this many
    const roomIn = <R,>(r: R): R => ((fits = (r as { fits?: number } | null)?.fits ?? fits), r);
    const offerFits = () => {
      if (!fits) return;
      // (pressed or said, it goes the way of anything they ask, with every check that has)
      const less = fits === 1 ? "the first problem" : `the first ${fits} problems`, options = [{ label: `Do ${less}`, say: `do ${less}` }];
      chipsRef.current = { seen: "What fits this month", options };
      setOffer({ seen: "What fits this month", options });
    };
    const results: SweepState["results"] = [];
    let state: SweepState = { items: [], index: -1, status: "scanning", results };
    const show = (patch: Partial<SweepState>) => {
      if (mine !== sweepRun.current || (sweepStop.current && patch.status !== "stopped")) return;
      state = { ...state, ...patch, results: [...results], fill: sweepFill.current };
      setSweep(state);
    };
    /** The page is about to move: the tags and the frame of this screen are gone first. */
    const clearPage = async (status: SweepState["status"]) => {
      show({ status, items: [], index: -1 });
      setBox(null);
      await sleep(40);
    };
    show({});
    setMood("looking");
    // fill in by default (Settings can change that); "show me the answers" or the progress-bar button = just show
    sweepFill.current =
      fillOverride ??
      (await window.milo.prefs
        .get()
        .then((p) => p.autofill !== false)
        .catch(() => true));
    show({ fill: sweepFill.current });
    if (!orElse) say(sweepFill.current ? "Reading the page." : "Reading the page. I'll show you each answer and how I got it.").then(() => setBubble(null));

    const ask = lastAsk.current; // "...and fill in Jake for the name": the whole request goes with the plan
    // where to start: the student's place, moved up only to the start of the set (never the top of a long doc);
    // the top only for "go back over it"
    // one question: lock on, put the answer in (or just show it)
    const doItem = async (it: SweepItem, items: SweepItem[]) => {
      show({ items, index: items.indexOf(it), status: "working" });
      setBox(it.box);
      setLocked(true);
      sfx.lock();
      await moveTo({ x: it.box.x + it.box.width + 12, y: it.box.y - MILO_H * 0.35 }, "jump");
      setMood("writing");
      await sleep(sweepFill.current ? 450 : 900); // time to read the work card
      let filled = false;
      if (sweepFill.current && it.kind !== "none" && it.screen) {
        setMood("pointing");
        const r = await window.milo.sweepFill(it);
        filled = r.ok;
        if (r.ok) sfx.tick();
      }
      const prev = results.findIndex((r) => r.label === it.label);
      if (prev >= 0) results[prev] = { label: it.label, answer: it.answer, filled: filled || results[prev].filled };
      else results.push({ label: it.label, answer: it.answer, filled });
      show({});
      await sleep(150);
      return filled;
    };

    const run = `sweep-${Date.now()}`;
    let showing = !sweepFill.current; // as the loop sees it: switching on the progress bar mid-way does not change it
    const range = wantedRange(ask), stopped = () => sweepStop.current || mine !== sweepRun.current;
    let onScreen: SweepItem[] = []; // showing answers: the questions where the student is, for the tags
    /** He could not scroll (the homework window is gone): the run ends here, and what he has stays on the card. */
    const scrolled = <R extends { ok: true } | { ok: false; text: string }>(r: R) => {
      if (!r.ok) throw new Error(r.text);
      return r as Extract<R, { ok: true }>;
    };
    /** All questions are listed: the card has every one of them, and the answers come in (homeworkRun.ts). */
    const answerAll = (list: Listed) =>
      answerList(
        {
          // (main reads the same number as the group, once there is a list)
          read: (group) => window.milo.sweepRead(group, ask, name) as unknown as Promise<{ ok: true; answers: Answer[]; back?: string } | { ok: false; text: string }>,
          show: (lines, left) => {
            results.splice(0, results.length, ...lines);
            show({ status: "scanning", live: true, left, line: "Working out the answers" });
          },
          stopped,
        },
        list
      );
    /** The homework is a file in the class: he reads that, all of it, wherever the student is on the page (Dec 24). Nothing
     *  can be typed into it, so the answers are shown. null = there is no such file. */
    const fromFile = async (): Promise<SweepOutcome | null> => {
      if (areaOn.current) return null;
      show({ line: "Getting the homework" });
      const r = roomIn(await window.milo.sweepPlan([], ask, name, { run, show: true, whole: "file" }).catch(() => null));
      if (!stopped() && r && !r.ok && r.ask) return { results: [], missed: [], error: r.text };
      if (stopped() || !r?.ok || !r.whole) return stopped() ? { results, missed: [], stopped: true } : (show({ line: undefined }), null);
      const readOnly = sweepFill.current;
      sweepFill.current = showing = false;
      void moveTo(home(), "jump").then(() => setMood("looking"));
      return { ...(await answerAll(r.whole)), ...(readOnly ? { readOnly } : {}) };
    };
    const file = await fromFile().catch(() => null);
    if (!file && orElse) {
      if (mine !== sweepRun.current) return;
      over();
      setSweep(null);
      return began === runId.current ? orElse() : undefined; // (he asked for something else meanwhile)
    }
    // the same loop the worksheet test bench runs (sweepCore.ts)
    const out = file ?? await sweepCore<SweepItem>(
      {
        plan: async (skip) => {
          const r = roomIn(await window.milo.sweepPlan(skip, ask, name, { run, show: showing, ...(areaOn.current ? {} : { whole: true as const }) }));
          if (r.ok) state.window = r.window;
          return r;
        },
        fill: doItem,
        // showing answers: he scrolls on while the AI reads, and the card grows (readThrough.ts)
        through: async (first, { fromTop: top }) => {
          void moveTo(home(), "jump").then(() => setMood("looking")); // (his corner: the card stands beside it)
          // the card stands where it covers no question of this screen, and stays there
          const corner = home(), boxes = first.read.items.map((it) => withTag(it.box));
          state.card = clearPlace(cardPlaces(window.innerWidth, window.innerHeight, { x: corner.x, y: corner.y, width: MILO_W, height: MILO_H }, MARGIN), boxes);
          // every screen first, top to bottom, then all of it at once. (An area he picked, or one question on each page with
          // a Next button: screen by screen, as before.)
          if (!areaOn.current && !first.read.next) {
            show({ status: "scanning", live: true, line: "Going to the top" });
            const way = await walkPages({ step: (to) => window.milo.sweepStep(to, undefined, first.read.area), drop: (look) => window.milo.sweepDrop(look), stopped, seen: (n) => show({ line: `Reading page ${n}` }) }, first.look);
            if (stopped()) return { results, missed: [], stopped: true };
            if (!way.ok) throw new Error(way.text);
            show({ line: "Listing every question" });
            const r = roomIn(await window.milo.sweepPlan([], ask, name, { run, show: true, whole: way.looks }));
            if (stopped()) return { results, missed: [], stopped: true };
            const few = r.ok ? null : firstOnly(first.read.items, range, r);
            if (few) {
              if (!few.offer) fits = 0;
              onScreen = few.here;
              return few.out;
            }
            if (!r.ok || !r.whole) return { results: [], missed: [], ...(r.ok || r.none ? { empty: true } : { error: r.text }) };
            return { ...(await answerAll(r.whole)), ...(way.cut || (first.read.more && !way.moved) ? { stuck: true } : {}) };
          }
          const all = await readThrough<SweepItem>(
            {
              step: (to, at, area) => window.milo.sweepStep(to, at, area),
              read: (look) => window.milo.sweepRead(look, ask, name),
              drop: (look) => window.milo.sweepDrop(look),
              show: (lines, p) => {
                results.splice(0, results.length, ...lines);
                show({ status: "scanning", live: true, line: p.phase === "checking" ? "Checking the last answers" : `Reading page ${p.looks}` });
              },
              stopped,
              log: (ev, data) => bb(ev, data),
            },
            first,
            { range, noScroll: areaOn.current, fromTop: top }
          );
          onScreen = all.here;
          return all;
        },
        scroll: async (area) => {
          await clearPage("scrolling");
          const r = scrolled(await window.milo.scrollPage(area as MiloRect | undefined));
          show({ status: "scanning" });
          return r.moved !== false;
        },
        top: async () => {
          await clearPage("scanning");
          scrolled(await window.milo.scrollTop());
        },
        up: async () => {
          await clearPage("scrolling");
          const r = scrolled(await window.milo.scrollPage(undefined, true));
          show({ status: "scanning" });
          return r.moved !== false;
        },
        next: async (at) => {
          // one question per page: press Next (never Submit) like a student would
          await clearPage("scrolling");
          const p = at as { x: number; y: number };
          await window.milo.sweepFill({ label: "next", work: "", answer: "", box: { x: 0, y: 0, width: 0, height: 0 }, kind: "choose", point: null, screen: p }, { next: true });
          await sleep(700);
        },
        stopped,
        log: (ev, data) => bb(ev, data),
        onReadOnly: () => {
          // a PDF or a doc in a viewer: nowhere to type, so every answer goes on the card instead
          sweepFill.current = false;
          showing = true;
          show({ fill: false });
        },
        onPhase: (ph) => {
          if (ph === "checking") {
            show({ status: "scanning" });
            setBox(null);
            say("Double-checking I got everything.").then(() => setBubble(null));
          }
        },
      },
      // start where they are; a picked area never scrolls; "1 through 13" stops at 13
      { fill: sweepFill.current, start: fromTop ? "top" : "here", noScroll: areaOn.current, range }
    ).catch((err: Error): SweepOutcome => ({ results, missed: [], ...(stopped() ? { stopped: true } : { error: err.message }) }));
    if (mine !== sweepRun.current) return; // closed, or another run took over
    if (out.stopped) return over(), show({ status: "stopped", items: [], index: -1 });
    if (out.error === THEIR_TEST || out.error === IS_IT_REAL) return over(), setBox(null), setSweep(null), theirsAlone(out.error, () => void runSweep(fillOverride, fromTop, orElse));
    if (out.error) {
      over(results.some((r) => r.answer && r.answer !== WAITING) ? "done" : "failed");
      setMood("idle");
      setBox(null);
      show({ status: "error", message: out.error, items: [], index: -1 }); // (what he had is on the card)
      offerFits();
      return void say(out.error).then(() => setBubble(null));
    }
    if (out.empty) {
      over("done"); // (nothing to answer there: he looked, and that is all there was to do)
      setMood("idle");
      await say("I don't see any questions to answer on this page.");
      setBubble(null);
      return setSweep(null);
    }
    results.splice(0, results.length, ...out.results);
    // home first: the answers are on the disk (Home base reads them there, open or not) before he says he is done
    void window.milo.work
      .save({ lines: out.results, check: [...(out.whole?.need ?? []), ...(out.whole?.failed ?? []), ...out.missed], said: ask, whole: !!out.whole })
      .catch(() => false)
      .then((ok) => bb("work_saved", { ok, n: out.results.length }));
    setBox(null);
    show({ status: "done", ...(state.live ? { items: onScreen, index: 0 } : {}) });
    sweepDoneAt.current = Date.now();
    // (the card and what he says do not wait for his hops)
    const hops = state.live && onScreen.length ? showTags(onScreen, mine, (index) => show({ index })) : (moveTo(home(), "jump"), null);
    if (!hops && state.live) window.milo.sweepDrop(undefined, "done");
    if (!hops) setMood(out.missed.length ? "idle" : "celebrating");
    if (!out.missed.length) sfx.success();
    bb("sweep_done", { fill: sweepFill.current, n: out.results.length, missed: out.missed });
    {
      // what Milo did is part of the conversation: "did you fill it in?" gets a true answer (RC1)
      const typed = out.results.filter((x) => x.filled).length, got = out.results.filter((x) => x.answer !== COULD_NOT).length;
      window.milo.convo.note({ type: "did", what: `Answered ${got} question${got === 1 ? "" : "s"} on the worksheet${sweepFill.current && !out.readOnly ? `, typed ${typed} into the boxes` : ", shown on my card"}${out.missed.length ? ` (missed ${out.missed.join(", ")})` : ""}` });
      window.milo.convo.note({ type: "doc", kind: "worksheet", title: "the worksheet on screen" });
    }
    await say(andSay(sweepSummary(out, sweepFill.current && !out.readOnly, ask), out.back ?? ""));
    setBubble(null);
    await hops;
    over("done");
    if (out.short && mine === sweepRun.current) offerFits();
    if (mine === sweepRun.current) setMood("happy");
  };
  /** "Do problem 16", "do 16, only part b": when the homework is a file of the class, he works on that, with its data files,
   *  and not only with what the screen shows (Dec 25: "the data file isn't on your screen"). Else as ever. */
  const doNamed = (mode: string, text: string, sure: boolean, look: () => void) => {
    if (mode === "do" && sure && !lessonRef.current && !areaOn.current && namesProblem(text)) return void runSweep(false, false, look);
    look();
  };
  /** Milo hops along the questions on the screen, the purple frame around each, and leaves its answer beside it: 3 seconds
   *  in all at most. Only where the question really is now (tagWatch.ts); the page moved: he stops, the tags follow it. */
  const showTags = async (items: SweepItem[], mine: number, onto: (index: number) => void) => {
    const live = () => mine === sweepRun.current && !lessonRef.current;
    for (let i = 0; i < 30 && live() && !tagView.current; i++) await sleep(50);
    const each = clamp(3000 / items.length, 120, 600), from = Date.now();
    for (let i = 0; i < items.length && live() && tagView.current && Date.now() - from < 3000 - each; i++) {
      const b = boxNow(items[i].box, i, tagView.current);
      if (b) {
        setBox(b);
        setLocked(true);
        sfx.lock();
        void moveTo({ x: b.x + b.width + 12, y: b.y - MILO_H * 0.35 }, "jump");
        await sleep(each);
      }
      if (live()) onto(i + 1);
    }
    if (!live()) return;
    window.milo.sweepDrop(undefined, "done"); // the run is over: no picture of the page is kept (what the tags follow is their own patch)
    setBox(null);
    onto(items.length); // (and he goes to his corner: the effect below)
  };
  const stopSweep = () => {
    sweepStop.current = true;
    window.milo.stopTask();
    hush();
    setBox(null);
    setSweep((s) => s && { ...s, status: "stopped", items: [], index: -1 }); // (at once: an answer still on its way changes nothing)
  };
  // He never stands on a tag, nor on the card: where his corner is one, he stands a little further along the bottom.
  useEffect(() => {
    if (!sweep?.live || sweep.status !== "done" || box) return; // (while he hops, he is where the frame is)
    const t = window.setTimeout(() => {
      const taken = [...tagsUp.values(), ...(cardAt ? [cardAt] : [])], h = home();
      const at = (p: Pos) => ({ x: p.x, y: p.y, width: MILO_W, height: MILO_H });
      const along = Array.from({ length: 24 }, (_, i) => at({ x: clamp(h.x + (h.x > window.innerWidth / 2 ? -1 : 1) * i * 60, MARGIN, window.innerWidth - MILO_W - MARGIN), y: h.y }));
      const to = clearPlace(along, taken);
      if (Math.hypot(to.x - posRef.current.x, to.y - posRef.current.y) > 4) void moveTo(to, "jump").then(() => setMood("happy"));
    }, 250);
    return () => window.clearTimeout(t);
  }, [sweep?.live, sweep?.status, box, tagsUp, cardAt, moveTo]);
  /** Something else begins while a run goes on: the run ends, its pictures and what waits for the AI go. (Nothing else is
   *  stopped, and nothing happens when there is no run.) */
  const endSweepRun = () => {
    if (!sweepLive.current) return;
    sweepLive.current = false;
    sweepRun.current++;
    window.milo.sweepDrop();
    setBox(null);
    setSweep((s) => (s && s.status !== "done" ? { ...s, status: "stopped", items: [], index: -1 } : s));
  };
  const closeSweep = () => {
    if (sweep && sweep.status !== "done") stopSweep();
    sweepStop.current = true;
    sweepLive.current = false;
    sweepRun.current++;
    window.milo.sweepDrop(); // (nothing of the page is kept)
    setSweep(null);
    setBox(null);
    setLocked(false);
    hover(false);
  };

  // ---- Build-a-Tool ---------------------------------------------------------------
  const closeOthers = () => {
    kitRef.current?.close();
    runId.current++;
    setBusy(false); // (as in runTask)
    hush();
    setChatOpen(false);
    setLesson(null);
    setBox(null);
    setResearchQ(null);
    endSweepRun();
    setSweep(null);
  };
  const startBuild = (request: string) => {
    closeOthers();
    setRpSize("compact");
    setTool({ request, id: Date.now() });
    setMood("writing");
    say("Building it now. Watch.").then(() => setBubble(null));
    setTimeout(() => window.milo.build(request), 60);
  };
  const openTool = (t: SavedTool) => {
    closeOthers();
    setRpSize("half");
    setTool({ request: t.title, id: Date.now(), existing: t });
    setMood("happy");
  };
  const closeTool = () => {
    window.milo.stopBuild();
    setTool(null);
    hover(false);
    setMood("idle");
  };
  const onToolDone = async (title: string) => {
    setMood("celebrating");
    sfx.success();
    setRpSize((s) => (s === "compact" ? "half" : s)); // give the new tool room
    await say(`Done. Your ${title} is ready.`);
    setBubble(null);
    setMood("happy");
  };
  const onToolSaved = (t: SavedTool) => {
    const next = [t, ...tools.filter((x) => x.id !== t.id)];
    setTools(next);
    saveTools(next);
  };

  // ---- Watch Me Work ----------------------------------------------------------------
  const watchBusy = useRef(false);
  const lastFlag = useRef<MiloBox | null>(null);
  const showMistake = async (b: MiloBox, hint: string) => {
    setChatOpen(false);
    hover(false);
    setFlag({ box: b, hint });
    sfx.alert();
    // Stand to the right of the mistake (usually empty space), or the left if there's no room.
    const right = b.x + b.width + 14;
    const onRight = right + MILO_W < window.innerWidth - MARGIN;
    await moveTo({ x: onRight ? right : b.x - MILO_W - 14, y: b.y + b.height / 2 - MILO_H * 0.55 }, "jump");
    setFacing(onRight ? "left" : "right");
    setMood("pointing");
    await say(hint);
    setBubble(null);
    setTimeout(() => setFlag((f) => (f && f.box === b ? null : f)), 7000);
    setMood("idle");
  };
  const checkOnce = async (force: boolean) => {
    if (watchBusy.current) return null;
    watchBusy.current = true;
    try {
      return await window.milo.watchCheck(force);
    } finally {
      watchBusy.current = false;
    }
  };
  // Every few seconds, if the screen changed and Milo isn't busy, take a quiet look.
  useEffect(() => {
    if (!watching) return;
    const t = window.setInterval(async () => {
      if (lessonRef.current || working || sweep || tool || researchQ || speaking) return;
      const r = await checkOnce(false);
      if (!r || !r.ok || !r.changed || !r.mistake || !r.box) return;
      const p = lastFlag.current;
      if (p && Math.hypot(p.x - r.box.x, p.y - r.box.y) < 40) return; // already told you about this one
      lastFlag.current = r.box;
      showMistake(r.box, r.hint || "Take another look at this part.");
    }, 6000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, working, sweep, tool, researchQ, speaking]);

  const setWatch = (on: boolean) => {
    setChatOpen(false);
    setWatching(on);
    lastFlag.current = null;
    window.milo.watchReset();
    if (!on) setFlag(null);
    say(on ? "Okay, I'll watch quietly and only speak up if something's off." : "Okay, I stopped watching.").then(() => setBubble(null));
  };
  /** "Milo, check this": the work on screen vs. the rubric they copied / instructions on screen. Never blocks Submit. */
  const runPreflight = async () => {
    setPreflight(null);
    setMood("looking");
    setBubble("Checking your work against the requirements…");
    const load = loadRun.current;
    const r = await window.milo.preflight().catch(() => ({ ok: false as const, text: "I couldn't check right now." }));
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    if (!r.ok && (r as { asked?: boolean }).asked) return void setMood("idle"); // "Which one?" buttons are up
    if (!r.ok && r.text === IS_IT_REAL) return theirsAlone(r.text, () => void runPreflight()); // (a button too: the last line they said is another thing)
    if (!r.ok) return say(r.text || "I couldn't check right now.").then(() => setBubble(null));
    const fix = r.items.filter((i) => i.status === "confirmed").length;
    const look = r.items.filter((i) => i.status === "possible").length;
    bb("preflight_done", { items: r.items.length, fix, look, rubric: !!r.rubricFrom });
    setPreflight(r);
    setMood(fix ? "pointing" : "happy");
    if (!fix && !look) sfx.success();
    const line = !r.items.length
      ? r.requirements_seen
        ? "Everything I can check looks good. Nice."
        : "I didn't see a rubric, but nothing looks wrong. Copy the rubric and ask again for a real check."
      : `${fix ? `${fix} thing${fix > 1 ? "s" : ""} to fix` : ""}${fix && look ? ", " : ""}${look ? `${look} to double-check` : ""}.`;
    say(line).then(() => setBubble(null));
  };
  const checkWorkNow = async () => {
    setChatOpen(false);
    hover(false);
    if (await heldBack("check", "")) return;
    // beta: the rubric-aware check, if the student turned it on
    if ((await window.milo.prefs.get().catch(() => null))?.preflight) return runPreflight();
    setMood("looking");
    setBubble("Checking your work…");
    const load = loadRun.current;
    const r = await checkOnce(true).catch(() => null);
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    if (!r || !r.ok) return say(r && !r.ok ? r.text : "I couldn't check right now.").then(() => setBubble(null));
    if (r.mistake && r.box) return showMistake(r.box, r.hint || "Take another look at this part.");
    setMood("happy");
    sfx.tick();
    await say("Looks right so far.");
    setBubble(null);
  };

  // ---- Daily Brief ------------------------------------------------------------------
  const greeting = () => {
    const h = new Date().getHours();
    const part = h < 5 ? "Hey" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    return `${part}${name ? `, ${name}` : ""}.`;
  };
  /** The brief's card: past due first, then this week (due within 48 h marked urgent). */
  const briefCard = <T extends { due_iso?: string }>(b: { week: T[]; pastDue: T[] }, now: number) => [
    ...b.pastDue.map((x) => ({ ...x, urgent: true })),
    ...b.week.map((x) => ({ ...x, urgent: new Date(x.due_iso!).getTime() - now < 48 * 3600e3 })),
  ];
  const startBrief = (spoken: boolean) => {
    if (!spoken) unasked.current = true;
    if (!portal && !spoken && newBaseRef.current) return; // (no school yet: Aevos offers it, quietly)
    if (!portal) {
      setBrief({ phase: "setup" });
      say(greeting()).then(() => setBubble(null));
      return;
    }
    setBrief({ phase: "loading" });
    if (spoken) setMood("looking");
    // D2L's own data first: uses the sign-in in Chrome, about a second, no AI. Reading the page only if that fails.
    void window.milo.d2lDue(portal, { brief: true }).then((r) => {
      bb("brief_d2l", r.ok ? { ok: true, items: r.items.length } : { ok: false, signin: r.signin });
      if (!r.ok) return setBriefRun(Date.now());
      const now = Date.now();
      // the voice's own lists (this week, and past due) and its words: the brief and "what's due" always agree
      // `pending`: items D2L's list left out because their status couldn't be read: no count stated as whole
      const b = morningBrief([...r.items, ...(r.closing ?? [])], now, { pending: r.pending ?? 0 });
      briefLaterRef.current = (r.pending ?? 0) > 0;
      void onBrief({ phase: "ready", items: briefCard(b, now), spoken: b.spoken, pending: r.pending ?? 0 });
    });
  };
  /** Save D2L's calendar link once (quietly), so "what's due" works even when every sign-in has run out. */
  /** Keep Milo's classes lined up with D2L (once a day, and right after D2L is connected). */
  const syncClasses = async (p = portal, force = false) => {
    if (!p) return;
    try {
      if (!force && localStorage.getItem("milo.classesSynced") === new Date().toDateString()) return;
      localStorage.setItem("milo.classesSynced", new Date().toDateString());
    } catch {
      /* ignore */
    }
    const r = await window.milo.classesSync(p).catch(() => null);
    bb("classes_sync", { changed: !!r?.changed, added: r?.added?.length ?? 0 });
    if (r?.changed && r.names?.length) say(`I lined up your classes with D2L: ${r.names.join(", ")}.`).then(() => setBubble(null));
  };
  const saveFeed = (url: string) => {
    try {
      localStorage.setItem("milo.feed", url);
    } catch {
      /* ignore */
    }
    setFeed(url);
  };
  const ensureFeed = async (p = portal) => {
    if (!p || feed) return;
    const url = await window.milo.d2lFeedUrl(p).catch(() => null);
    bb("feed_auto", { found: !!url });
    if (url) return saveFeed(url);
    // No link yet: D2L only makes one after "Reset" on its Subscribe page. Offer it once.
    let asked = true;
    try {
      asked = localStorage.getItem("milo.feedOffered") === "1";
    } catch {
      /* ignore */
    }
    // TCU's D2L hides its Subscribe button and its Reset doesn't work outside the calendar, so the offer is off for now.
    // Still there by voice: "set up my calendar backup" / "connect my calendar".
    void asked;
  };
  /** "Want a backup so I can always see what's due?" Yes: open D2L's Subscribe page, they tap Reset, Milo saves the link. */
  const feedOfferRef = useRef<{ portal: string; at: number } | null>(null);
  const offerFeed = async (p: string) => {
    if (speakingRef.current || offerRef.current || feedOfferRef.current) return window.setTimeout(() => void offerFeed(p), 8000); // never talk over something else
    try {
      localStorage.setItem("milo.feedOffered", "1");
    } catch {
      /* ignore */
    }
    bb("feed_offer", {});
    setMood("happy");
    await say("Want a backup so I can always see what's due, even if you get signed out? I'll open a D2L page. Just tap Reset.");
    feedOfferRef.current = { portal: p, at: Date.now() };
    waitForAnswer();
  };
  const feedAnswer = (text: string): boolean => {
    const o = feedOfferRef.current;
    if (!o || Date.now() - o.at > 60e3) return false;
    const a = parseAnswer(text);
    feedOfferRef.current = null;
    if (!a) return false;
    endAnswer(a);
    bb("feed_offer_answer", { answer: a });
    if (a === "no") {
      say("No problem. Say “set up my calendar backup” anytime.").then(() => setBubble(null));
      return true;
    }
    void setUpFeed(o.portal);
    return true;
  };
  const setUpFeed = async (p: string) => {
    const page = await window.milo.d2lSubscribeUrl(p);
    if (!page) {
      say("I couldn't open D2L's calendar page. Make sure you're signed in to D2L, then try again.").then(() => setBubble(null));
      return;
    }
    const chrome = await window.milo.d2lOpenChrome(page);
    await say(chrome ? "Opened it in Chrome. Tap Reset, and I'll grab the link." : "Opened it. Tap Reset, and I'll grab the link.");
    setBubble(null);
    for (let i = 0; i < 40; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      const url = await window.milo.d2lFeedUrl(p).catch(() => null);
      if (url) {
        saveFeed(url);
        bb("feed_set", { seconds: (i + 1) * 3 });
        sfx.success();
        setMood("happy");
        await say("Got it. Your backup is set. You can close that tab.");
        setBubble(null);
        return;
      }
    }
    bb("feed_set_timeout", {});
  };
  /** Signed out of D2L: Chrome first (sign in there, Milo picks it up), else Milo's own sign-in. Never a wrong answer. */
  const fixingD2l = useRef(false);
  const fixD2l = async (): Promise<boolean> => {
    if (!portal || fixingD2l.current) return false;
    fixingD2l.current = true;
    try {
      const c = await window.milo.d2lCheck(portal);
      if (c.ok) return true;
      bb("d2l_fix", { chrome: c.chrome });
      setMood("thinking");
      if (!c.chrome) {
        setBrief(null);
        setSignIn(true); // Milo's own sign-in window
        await say("Your D2L sign-in ran out. Sign in here once, and check “Keep me signed in” so I won't ask again.");
        setBubble(null);
        return false;
      }
      await say("Your D2L sign-in ran out. I'm opening it in Chrome. Sign in there, and check “Keep me signed in.” I'll pick it up on my own.");
      setBubble(null);
      await window.milo.d2lOpenChrome(portal);
      for (let i = 0; i < 45; i++) {
        await new Promise((res) => setTimeout(res, 4000));
        if ((await window.milo.d2lCheck(portal)).ok) {
          bb("d2l_fixed", { via: "chrome", seconds: (i + 1) * 4 });
          sfx.success();
          setMood("happy");
          await say("Got it, you're signed in.");
          setBubble(null);
          void ensureFeed();
          void syncClasses(portal, true);
          return true;
        }
      }
      bb("d2l_fix_timeout", {});
      return false;
    } finally {
      fixingD2l.current = false;
    }
  };
  const onBrief = async (st: BriefState) => {
    setBrief(st);
    if (st.phase === "ready") {
      try {
        localStorage.setItem("milo.briefItems", JSON.stringify(st.items));
      } catch {
        /* ignore */
      }
      const r = mergeScan(radarRef.current, st.items, Date.now());
      setRadar(markWarned(r, pendingAlerts(r, Date.now()).filter((a) => !a.why.includes("moved")), Date.now()));
    }
    setBriefRun(0);
    if (st.phase === "ready") {
      setMood("happy");
      await say(`${greeting()} ${st.spoken || (st.items.length || (st.pending ?? 0) > 0 ? "" : "Nothing due soon. You're all caught up.")}`.trim());
      setBubble(null);
      if (firstBrief.current) {
        firstBrief.current = false;
        const it = firstOffer(st.items);
        if (it) await offerStart(it);
      }
    } else if (st.phase === "signin") {
      setBrief(null);
      if (await fixD2l()) startBrief(false);
    }
  };
  const setPortalUrl = (url: string) => {
    const u = /^https?:\/\//.test(url) ? url : `https://${url}`;
    setPortal(u);
    try {
      localStorage.setItem("milo.portal", u);
    } catch {
      /* ignore */
    }
    // Already signed in to D2L in Chrome? Then there's nothing to sign in to.
    void window.milo.d2lCheck(u).then((c) => {
      bb("portal_set", { signedIn: c.ok, via: c.via ?? null, chrome: c.chrome });
      if (c.ok) {
        setBrief(null);
        say("You're already signed in to D2L, so I'm connected.").then(() => setBubble(null));
        scanRadar();
        void ensureFeed(u);
        void syncClasses(u, true);
      } else setBrief({ phase: "signin" });
    });
  };
  // Connected or turned off in Aevos (its Settings): the same here at once, not after a restart.
  const connectedRef = useRef<(p: string) => void>(() => {});
  connectedRef.current = (p) => void ensureFeed(p);
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === "milo.feed") {
        if (!e.newValue) setRadar(withoutSource(radarRef.current, "feed"));
        return setFeed(e.newValue ?? "");
      }
      if (e.key === "milo.name") return setNameState(e.newValue ?? "");
      if (e.key === "milo.onboarded" && e.newValue === "1") return setSetup(false); // (they are home: from here on he may speak up about what is due)
      if (e.key !== "milo.portal") return;
      const p = e.newValue ?? "";
      setPortal(p);
      setBrief(null);
      if (!p) (setRadar(withoutSource(radarRef.current, "d2l")), setRadarView(null)); // (turned off: what D2L said is let go of too)
      if (p) connectedRef.current(p);
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  // Greet once a day when Milo starts.
  useEffect(() => {
    const today = new Date().toDateString();
    let last = "";
    try {
      last = localStorage.getItem("milo.lastBrief") || "";
      localStorage.setItem("milo.lastBrief", today);
    } catch {
      /* ignore */
    }
    if (last === today) return;
    if (!setupDone()) return; // first run: setup comes first, the brief after
    const t = window.setTimeout(() => startBrief(false), 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When a panel goes half screen, Milo steps to its left edge so he's never hidden behind it.
  useEffect(() => {
    if (!(researchQ || tool || quiz)) return;
    if (rpSize === "half") moveTo({ x: Math.round(window.innerWidth / 2) - MILO_W - 28, y: home().y }, "jump");
    else if (rpSize === "compact") moveTo(home(), "jump");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rpSize, !!(researchQ || tool || quiz)]);

  // ---- Exam-proof mode: a practice test like the real one, from what this class covered ----
  const lastForecastCourse = useRef("");
  const startExam = async (kind: string, course: string) => {
    const now = Date.now();
    const cls = course || upcoming(radarRef.current, now, 21).find((x) => /exam|quiz|midterm|final|test/i.test(`${x.kind} ${x.title}`))?.course || "";
    if (!cls) {
      say(`Which class? Say it like: make me a practice ${kind} for stats.`).then(() => setBubble(null));
      return;
    }
    closeOthers();
    setTool(null);
    setQuiz(null);
    hover(false);
    setMood("thinking");
    void say(`On it. Writing your practice ${kind} now, give me a few seconds.`); // it takes ~15s: say so right away
    setBubble(`Writing your practice ${kind}…`);
    const soon = upcoming(radarRef.current, now, 30)
      .filter((x) => !course || x.course.toLowerCase().includes(course.toLowerCase()) || course.toLowerCase().includes(x.course.toLowerCase()))
      .slice(0, 8)
      .map((x) => `${x.title} (${x.kind}, due ${x.due})`)
      .join("; ");
    const load = loadRun.current;
    const r = await window.milo.exam({ course: cls, kind, extra: soon }).catch(() => ({ ok: false as const, text: "I couldn't write that one. Try again in a moment." }));
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    if (!r.ok || !r.questions.length) {
      setMood("idle");
      await say(r.ok ? "I couldn't write that one. Save some notes to the class first?" : r.text);
      setBubble(null);
      return;
    }
    bb("exam_made", { course: cls, kind, questions: r.questions.length });
    setRpSize("half");
    setMood("happy");
    setQuiz({ id: Date.now(), topic: r.topic, questions: r.questions, focus: `practice ${kind}` });
    say(`Here's your practice ${kind}. ${r.questions.length} questions, just like the real thing. No peeking at notes!`).then(() => setBubble(null));
  };

  // ---- Quiz Mode --------------------------------------------------------------------
  const startQuiz = async (focus: string) => {
    closeOthers();
    setTool(null);
    setQuiz(null);
    hover(false);
    setMood("looking");
    setBubble("Writing your quiz…");
    const load = loadRun.current;
    const r = await window.milo.quiz(focus).catch(() => ({ ok: false as const, text: "I couldn't write that quiz. Try again in a moment." }));
    if (load !== loadRun.current) return; // stopped
    setBubble(null);
    if (!r.ok && (r as { asked?: boolean }).asked) return void setMood("idle");
    if (!r.ok && (r as { theirs?: boolean }).theirs) return theirsAlone((r as { text?: string }).text, () => void startQuiz(focus));
    if (!r.ok || !r.questions.length) {
      setMood("idle");
      await say(r.ok ? "I couldn't find enough material on screen to quiz you on." : r.text);
      setBubble(null);
      return;
    }
    setRpSize("half");
    setMood("happy");
    setQuiz({ id: Date.now(), topic: r.topic, questions: r.questions, focus });
  };
  const closeQuiz = () => {
    hush();
    setQuiz(null);
    hover(false);
    setBubble(null);
    setMood("idle");
  };
  const quizSay = async (text: string) => {
    await say(text);
    setBubble(null);
  };
  const onQuizFinished = async (score: number, total: number) => {
    const pct = score / Math.max(1, total);
    setMood(pct >= 0.7 ? "celebrating" : "happy");
    await say(pct === 1 ? `Perfect score. ${score} out of ${total}.` : `You got ${score} out of ${total}.${pct < 0.7 ? " Let's review the ones you missed." : " Nice work."}`);
    setBubble(null);
  };

  // ---- research panel -------------------------------------------------------------
  /** Asked for in Home base: his research runs with no box on the screen, and all of it lands in that chat. */
  const homeResearch = useRef<{ q: string; sources: { url: string; title: string }[] } | null>(null);
  const endedAtHome = (how: string, research = false) => window.milo.home.echo("ended", { how, research });
  useEffect(
    () =>
      window.milo.onResearch((ev) => {
        const h = homeResearch.current;
        if (!h) return; // (a box on the screen shows its own)
        if (ev.type === "status") window.milo.home.echo("step", ev.text);
        else if (ev.type === "query") window.milo.home.echo("step", `Searching: ${ev.text}`);
        else if (ev.type === "sources") h.sources.push(...ev.items.filter((x) => !h.sources.some((y) => y.url === x.url)));
        else if (ev.type === "error" || ev.type === "done") {
          homeResearch.current = null;
          setMood(ev.type === "done" ? "happy" : "thinking");
          endedAtHome(ev.type === "done" ? "Done" : "Couldn't finish", true);
          if (ev.type === "error") return void say(ev.text).then(() => setBubble(null));
          researchTop.current = ev.top;
          researchThread.current = [...researchThread.current, { q: h.q, a: ev.report?.text ?? ev.answer }].slice(-6);
          const src = h.sources.slice(0, 5);
          const quick = `${ev.answer.trim()}${src.length ? `\n\n### Sources\n${src.map((x, i) => `${i + 1}. [${x.title.replace(/[[\]]/g, "")}](${linkable(x.url)})`).join("\n")}` : ""}`;
          const text = ev.report ? `${ev.report.text}${ev.report.saved ? `\n\nSaved in your Library${ev.report.course ? ` under ${ev.report.course}` : ""}.` : "\n\nI couldn't save this one, so copy it if you want to keep it."}` : quick;
          setMessages((m) => [...m, { role: "user", content: h.q, at: Date.now() }, { role: "assistant", content: text.slice(0, 6000), at: Date.now(), feature: "research" }]);
          lastReply.current = text;
          lastAnswerAt.current = Date.now();
          window.milo.home.echo("report", text);
          turns.current = noteReply(turns.current, ev.answer, Date.now(), "research", false);
          if (!homeOpen.current) void say(ev.report?.saved ? "Your research is done. It's in your Library." : "Your research is done.").then(() => setBubble(null)); // home was closed or put away meanwhile
          setBubble(null);
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const startResearch = (q: string, spoken = true, followUp = false, how?: { report: boolean; chrome: boolean; course: string }) => {
    if (newBaseRef.current && Date.now() < homeQuietUntil.current) { // (typed there, so it is open)
      progress.current.answered();
      hush();
      runId.current++;
      setBusy(false); // (as in runTask)
      setChatOpen(false);
      setMood("looking");
      setBubble(null);
      setResearchQ(null); // (a box left open would show this one's steps as its own)
      const mine = (homeResearch.current = { q, sources: [] });
      window.milo.home.echo("research", {});
      window.milo.home.echo("step", how?.report ? "Starting your research" : "Looking it up");
      const over = (how: string, line: string) => {
        if (homeResearch.current !== mine) return; // it ended by itself, or a newer one took its place
        homeResearch.current = null;
        endedAtHome(how, true);
        setMood("idle");
        void say(line).then(() => setBubble(null));
      };
      // it always ends: with its report or its error (above), or here when it was stopped, whoever stopped it
      window.milo.research(q, followUp ? researchThread.current.slice(-4) : [], how).then(
        () => window.setTimeout(() => over("Stopped", "Stopped!"), 300),
        () => over("Couldn't finish", "I couldn't finish that research. Try again in a moment.")
      );
      return;
    }
    if (homeResearch.current) endedAtHome("Stopped", true); // this one takes its place
    homeResearch.current = null;
    progress.current.answered(); // (something shows right away: no progress line)
    kitRef.current?.close();
    if (!followUp || !researchQ) {
      researchThread.current = [];
      setResearchTurns([]);
      setRpAnchor({ x: pos.x, y: pos.y });
    } else setResearchTurns([...researchThread.current]);
    researchTop.current = null;
    runId.current++;
    setBusy(false); // (as in runTask)
    hush();
    setChatOpen(false);
    setLesson(null);
    setBox(null);
    setRpSize("compact");
    setResearchQ({ q, id: Date.now() });
    setMood("looking");
    setBubble(null);
    researchSpoken.current = spoken;
    // Let the panel mount (and start listening for events) before research begins.
    const history = researchThread.current.slice(-4);
    setTimeout(() => window.milo.research(q, history, how), 60);
    researchStart.current = { q, at: Date.now() };
  };
  startResearchRef.current = startResearch;
  const closeResearch = () => {
    researchStart.current = null;
    researchThread.current = [];
    researchTop.current = null;
    setResearchTurns([]);
    setRpAnchor(null);
    window.milo.stopResearch();
    tts.stop();
    setResearchQ(null);
    hover(false);
    setMood("idle");
    setBubble(null);
  };
  const onResearchDone = async (answer: string, top: string | null) => {
    researchTop.current = top;
    const q = researchStart.current?.q;
    if (q) {
      researchThread.current = [...researchThread.current, { q, a: answer }].slice(-6);
      researchStart.current = { q, at: 0 }; // finished: later speech is a follow-up, not a correction
    }
    const lead = answer
      .split("\n")
      .map((l) => l.trim())
      .find(Boolean)
      ?.replace(/^[-•]\s*/, "")
      .replace(/\*\*/g, "");
    setMood("happy");
    if (lead) {
      await say(lead.length > 220 ? lead.slice(0, 217) + "…" : lead);
      setBubble(null);
    }
    if (researchSpoken.current) listen();
  };

  // ---- "Milo got this wrong" ---------------------------------------------------------
  /** Milo's answer to the student's last real request (not a report, an aside or a heads-up). null = none yet. */
  const lastExchange = (): WrongExchange | null => exchangeToReport(turns.current);
  /** The small "Not right?" on a reply in the chat: that reply and the student message just before it. */
  const openWrongAt = (i: number) => {
    const m = messages[i];
    let j = i - 1;
    while (j >= 0 && messages[j].role !== "user") j--;
    if (!m || m.role !== "assistant" || j < 0) return;
    bb("wrong_report_open", { via: "button", feature: m.feature ?? "" });
    setWrong({ exchange: { student: messages[j].content, milo: m.content, feature: m.feature ?? lastFeature.current, askedAt: messages[j].at ?? null, answeredAt: m.at ?? null } });
  };

  // ---- chat (typed or spoken) ---------------------------------------------------
  /** An answer started early that nobody will use: stop it (and log it, so the cost can be measured). */
  const dropEarlyChat = (e: { s: ChatStream }, why: string) => {
    window.milo.askAbort(e.s.id);
    bb("cost_extra_call", { why: `early_chat_unused_${why}` });
  };
  /** The history chat() would send for these words (also used to start an answer early). */
  const chatHistory = (text: string, msgs: { role: Msg["role"]; content: string }[]) => {
    const L = lessonRef.current;
    const content = L ? `(We're working on "${L.topic}" on my screen.) ${text}` : text;
    // what they said in their other chats goes along too, short, so he knows it in every class (Jake, Dec 29). Their own Mac only:
    // a friend's room never sees it (roomMilo.ts answers there, from the room alone)
    const other = newBaseRef.current ? elsewhere(savedChats(), chatNow(text)?.id ?? null, text, (id) => aevosClasses.current.find((c) => c.id === id)?.name ?? "") : "";
    return [
      ...(other ? [{ role: "user" as const, content: `${FROM_ELSEWHERE}${other}` }, { role: "assistant" as const, content: "Got it." }] : []),
      // (the whole talk: brain.ts sends the part of it that fits)
      ...msgs.map((m) => ({ role: m.role, content: m.content })),
      { role: "user" as const, content },
    ];
  };
  /** The talk itself, without the note on their other chats: Home writes a spoken line down meanwhile, which changes that note. */
  const talkKey = (h: { content: string }[]) => JSON.stringify(h[0]?.content.startsWith(FROM_ELSEWHERE) ? h.slice(2) : h);
  const chat = async (text: string, spoken = false, o: { inLesson?: boolean; /** his whole answer, only when he really gave one */ onAnswer?: (t: string) => void } = {}) => {
    // (typed in Aevos too: without their own line, the next thing they typed went out with his last answer cut off the front)
    const typedThere = !spoken && newBaseRef.current && Date.now() < homeQuietUntil.current;
    // typed in a chat in Aevos: that chat goes along whole, and the others in short (chatHistory)
    const history = chatHistory(text, typedThere ? talkBefore(chatNow(text)?.messages ?? []) : messages);
    if (spoken || typedThere) setMessages((m) => (typedThere && m.at(-1)?.role === "user" && m.at(-1)?.content === text ? m : [...m, { role: "user", content: text, at: Date.now() }]));
    setBusy(true);
    setMood("thinking");
    interrupted.current = false;
    cutRef.current = null;
    // Streamed: his voice starts on the first sentence while the rest is still being written. An answer started
    // while the card counted down is used if it was for exactly these words and this conversation.
    const e = earlyChat.current;
    earlyChat.current = null;
    let s: ChatStream;
    if (e && e.history === talkKey(history) && Date.now() - e.at < 30_000) {
      s = e.s;
      window.milo.askUsed(s.id);
      bb("chat_early_used", {});
    } else {
      if (e) dropEarlyChat(e, "other_words");
      s = startChatStream(history, true, newBaseRef.current && !spoken && Date.now() < homeQuietUntil.current);
    }
    const run = hushRun.current;
    const stop = stopRun.current;
    const first = await s.first;
    if (stopRun.current !== stop) {
      // "stop" (or a new request) before he said a word: drop the answer (and stop paying for it)
      window.milo.askAbort(s.id);
      bb("chat_stopped", {});
      setBusy(false);
      setMood("idle");
      return;
    }
    // hushed some other way (mute, push-to-talk, closing an app): the answer still comes, on screen, without the voice
    const voiced = () => hushRun.current === run && stopRun.current === stop;
    let firstSaid: Promise<void> = Promise.resolve();
    if (first && voiced()) {
      setBusy(false);
      setMood("happy");
      firstSaid = say(first, { full: true });
    }
    let reply = await s.done;
    let restart = false;
    if (!reply.ok || !reply.text) {
      // the stream failed: one fallback call (never two). If he already said its first sentence, he says he's
      // trying again and gives the new answer whole, so the chat and his voice tell one story.
      bb("cost_extra_call", { why: "chat_stream_failed" });
      reply = await window.milo.ask(history);
      restart = !!first && voiced();
    }
    if (stopRun.current !== stop) return void (setBusy(false), setMood("idle"));
    lastFeature.current = "chat";
    lastReply.current = reply.text;
    if (reply.ok) lastAnswerAt.current = Date.now();
    if (reply.ok) o.onAnswer?.(reply.text);
    const atHome = newBaseRef.current && Date.now() < homeQuietUntil.current; // (typed in Aevos)
    setMessages((m) => [...m, { role: "assistant", content: reply.text, at: Date.now(), feature: "chat" }]);
    setBusy(false);
    setMood("happy");
    // out loud: the first 2 or 3 sentences (about 15 s); the whole answer is in the chat
    const sp = spokenPart(reply.text);
    const spokeFirst = !!first && hushRun.current === run;
    const rest = restart ? `Let me try that again. ${sp.say}` : spokeFirst && sp.say.startsWith(first!) ? sp.say.slice(first!.length).trim() : spokeFirst && !reply.anew ? "" : sp.say; // (anew: what he said first was only the way in, the answer follows it)
    if (rest && voiceRef.current && !atHome) tts.prefetch(rest);
    if (atHome) {
      // the whole answer, as one message in the chat it was asked in (it used to stop after two or three sentences)
      window.milo.home.echo("whole", reply.text);
      progress.current.answered();
      setMood("idle");
      sw.mark("done");
      return setBubble(null);
    }
    await firstSaid;
    if (!voiced()) {
      setChatOpen(!o.inLesson); // quiet: the whole answer on screen (during a lesson: in his bubble, the lesson stays up)
      setBubble(o.inLesson ? reply.text.slice(0, 400) : null);
      return;
    }
    if (rest && !interrupted.current) await say(rest, { full: true });
    if (newBaseRef.current && !o.inLesson) window.milo.home.echo("whole", reply.text); // (out loud it is short; there it can be read)
    // (a question during a lesson is answered out loud, over the lesson: the chat log does not pop up. Dec 8, Jake.)
    if (sp.cut && !o.inLesson) setChatOpen(true);
    sw.mark("done");
    setBubble(null);
    if (spoken) listen();
  };

  // ---- voice commands -------------------------------------------------------------
  useEffect(() => {
    if (!chatOpen) return;
    const check = () => window.milo.bridgeStatus().then(setChromeOn).catch(() => {});
    check();
    const t = window.setInterval(check, 3000);
    return () => window.clearInterval(t);
  }, [chatOpen]);
  routeCtxRef.current = () => ({
    researchOpen: !!researchQ,
    researchTopic: researchQ?.q,
    inLesson: !!lessonRef.current,
    lessonTopic: lessonRef.current?.topic,
    ...(lessonRef.current && planRef.current
      ? {
          lessonProblem: planRef.current.problem || undefined,
          lessonParts: planRef.current.parts.length > 1 ? planRef.current.parts.map((p) => p.label).join(", ") : undefined,
          lessonPart: planRef.current.parts[Math.min(Math.max(0, partNow.current), planRef.current.parts.length - 1)]?.label || undefined,
          lessonMode: lessonModeRef.current,
          lessonSaid: lastSaid.current || undefined,
        }
      : {}),
    toolOpen: tool ? tool.request : undefined,
    kitOpen: kitApp ? kitRef.current?.describe() || `Milo's ${kitApp} app` : undefined,
    quizOpen: !!quiz,
    ...(takesWord() ? { testOk: true } : {}),
    lockinOn: lockOn,
    ...(newBaseRef.current ? { aevos: { classes: aevosClasses.current.map((c) => ({ id: c.id, name: c.name, code: c.code })), inHome: homeFront.current, ...(homeAt.current && homeOpen.current ? { at: homeAt.current } : {}), ...(lastMade.current && lastMade.current.app !== "note" && Date.now() - lastMade.current.at < 10 * 60e3 ? { made: { app: lastMade.current.app, title: lastMade.current.title } } : {}) } } : {}),
    lastCommand: (lastCommandSure.current && lastCommand.current) || undefined, // (an untrusted line never rides in the router context)
  });
  /** Something on screen is already waiting for an answer of its own (Milo's buttons, the radar card, a problem
   *  set, the paper panel, "which class was that?"): those answer "yes" / "the second one", not the conversation. */
  const localQuestion = () =>
    !!testAsked() ||
    !!problemQ.current?.waiting ||
    paperRef.current?.phase === "review" ||
    !!chipsRef.current ||
    !!radarViewRef.current ||
    !!openAsk() ||
    (!!guideOpen.current && Date.now() - guideOpen.current.at < 60e3) ||
    (!!lectureClassAsk.current && Date.now() - lectureClassAsk.current.at < 120e3) ||
    (!!paperTopic.current && Date.now() - paperTopic.current.at < 90e3) ||
    (!!offerRef.current && Date.now() - offerRef.current.at < 120e3) ||
    (!!feedOfferRef.current && Date.now() - feedOfferRef.current.at < 60e3) ||
    !!quizRef.current?.active();
  // Every turn goes through the one conversation state first (src/main/convoState.ts, RC1): "the second one",
  // "and when is it due?", "what about calc", "no, the stats one", "yes" become the thing they point at, or Milo
  // asks which one. Then the words go on to the rules and the router as before.
  const turnChain = useRef<Promise<unknown>>(Promise.resolve());
  routeRef.current = (raw: string, spoken = true) => {
    if (!spoken) trustNow(); // typed or clicked: surely the student
    // "quit", "stop listening", "mute": answered at once (typed or said), never queued behind a slow turn
    {
      const c = controlWords(raw);
      if (c) return void controlRef.current(c, spoken); // (a wait-answer flag set for it is cleared by handle)
    }
    // (W2 round 17: handle's "this is his wait answer" for this exact line, taken now so no later line can use it)
    const waitAnswer = spoken && waitAnswerLine.current !== null && waitAnswerLine.current === raw;
    waitAnswerLine.current = null;
    if (!spoken) {
      // typed: the request (and its timing marks, and its progress watch) starts here
      progress.current.stop();
      stopRun.current++;
      sw.begin({ how: "typed" });
      typedAsk.current = true;
      startProgress(raw);
    }
    const said = stripFiller(raw.replace(/[’‘]/g, "'").replace(/[“”]/g, '"'));
    // (W2 round 9: the line's own trust, read once now that it is accepted, before it waits behind earlier turns.
    // It goes with the line: a line heard while it waits never lends it its trust, or takes it away)
    const sure = !spoken || turnTrusted.current;
    // one turn at a time: a slow lookup can't let a later turn overtake an earlier one
    // (W2 round 17: his wait answer never goes through convo.resolve: a "yes", "2" or "no" is graded as said, never
    // rewritten into Milo's own pending question)
    turnChain.current = turnChain.current.then(() => (waitAnswer ? routeWaitAnswer(said, spoken, sure) : resolveAndRoute(said, spoken, sure))).catch(() => {});
  };
  /** His wait answer, carried from handle: routeNow's top check grades it on the carried flag (W2 round 17). */
  const routeWaitAnswer = (said: string, spoken: boolean, sure: boolean) => {
    waitAnswerCall.current = true;
    try {
      routeNow(said, spoken, sure);
    } finally {
      waitAnswerCall.current = false;
    }
  };
  const resolveAndRoute = (said: string, spoken: boolean, sure: boolean) =>
    // ("now save it to my notes": "it" is what he just made, never a class or a due date from earlier)
    newBaseRef.current && (!takeLanding(said).text || aboutFileRef.current(said)) ? routeNow(said, spoken, sure) :
    window.milo.convo
      .resolve(said, portal || "", localQuestion())
      .catch(() => ({ kind: "none" as const }))
      .then((r) => {
        // a new turn: a spoken "what's due" still waiting on D2L ends without another word (whatever this turn is)
        radarAskRef.current?.moved();
        radarAskRef.current = null;
        if (r.kind === "clarify" || r.kind === "reply") {
          bb("convo_" + r.kind, { text: said });
          setMood("idle");
          return void say(r.text).then(() => setBubble(null));
        }
        if (r.kind === "rewrite") {
          bb("convo_rewrite", { why: r.why, from: said, to: r.text });
          // "start the second one" after the due list: start that exact item (Milo's how-do-you-want-it card)
          if (r.item && r.why !== "pronoun" && /^(?:let'?s |ok(?:ay)? |can you |help me )?(?:start|begin|do|work on|tackle|open|get started on)\b/i.test(said) && r.item.course != null) {
            // (what D2L says it is goes along: a quiz with a plain name is still a quiz)
            return void chooseHow({ title: r.item.title, course: r.item.course ?? "", due: r.item.due ?? "", ...(r.item.kind ? { kind: r.item.kind } : {}) }, spoken);
          }
        }
        routeNow(r.kind === "rewrite" ? r.text : said, spoken, sure);
      });
  /** A line routed again later (after a pause, after the step before it, or "continue") with the trust of the turn
   *  that asked for it, never the live trust when it fires (W2 round 9). routeRef reads the trust when it accepts a
   *  line, so the turn's own is put back first. */
  const routeAgain = (text: string, spoken: boolean, sure: boolean) => {
    turnTrusted.current = sure;
    // (typed in Aevos: the steps after the first are answered there too, quietly. Dec 28: he said them out loud)
    if (newBaseRef.current && !spoken && Date.now() < homeQuietUntil.current) (homeQuietUntil.current = Date.now() + 120e3), (fromHome.current = true);
    routeRef.current(text, spoken);
  };
  /** "Explain it differently" / "I don't get it" / "simpler": the same problem and part, a NEW approach. The old
   *  explanation goes to the model with "don't reuse this". The third ask on a part offers a worked example. */
  const partWait = useRef(0); // the newest explanation being written: only that one clears "Thinking" when it is dropped
  const reexplain = async (spoken: boolean, worked = false) => {
    const L = lessonRef.current;
    const whole = wholeBox.current;
    if (!L || !whole) return;
    awaitNote({ kind: "gave_up" }); // ("I don't know", "explain it differently": a new explanation, not a grade)
    walkRef.current = walkOffer(walkRef.current, { kind: "gave_up" });
    const plan = planRef.current ?? planLesson(L, whole);
    const multi = isMulti(plan);
    const part = Math.min(Math.max(0, partNow.current), plan.parts.length - 1);
    const label = plan.parts[part].label;
    const key = `${lessonKey.current}|${label}`;
    let tries = 3;
    workedAsk.current = null;
    if (!worked) {
      const c = retries.current.ask(key);
      tries = c.tries;
      if (c.offer) {
        // two retries didn't land: offer the worked example instead of a third lap
        bb("reexplain_offer", { part: label, tries });
        partRun.current++;
        partCtl.current?.cancel();
        hush();
        workedAsk.current = { at: Date.now() };
        setOffer({
          seen: "",
          options: [
            { label: "Show a worked example", say: "", run: () => void reexplain(spoken, true) },
            { label: "No thanks", say: "", run: () => void (workedAsk.current = null) },
          ],
        });
        await say(WORKED_EXAMPLE_OFFER);
        setBubble(null);
        if (spoken || ears.current?.mode === "always") listen();
        return;
      }
    }
    const tok = ++partRun.current;
    const m: MiloMode = lessonModeRef.current === "do" ? "teach" : lessonModeRef.current;
    const req = lastRequest.current;
    const previous = previousExplanation(L.steps, plan, part);
    bb("reexplain", { part: label, tries, worked, previousChars: previous.length });
    window.milo.lookForget?.(); // a reused lesson for this problem would be the one they didn't get
    partCtl.current?.cancel();
    hush();
    setOffer(null);
    const run = runId.current; // (a new look or a task has its own "Thinking")
    partWait.current = tok;
    setBusy(true);
    setMood("thinking");
    void say(worked ? "Okay, a full worked example." : "Okay, let me try it a different way.");
    const r = await window.milo.look(m, req, whole, { previous, part: label || undefined, tries, worked }).catch(() => ({ ok: false as const, text: "error" }));
    if (tok !== partRun.current) return void (partWait.current === tok && run === runId.current && setBusy(false)); // they moved on meanwhile
    setBusy(false);
    if (!r.ok || !r.lesson.found || !r.lesson.steps.length) {
      setMood("idle");
      bb("reexplain_failed", { why: r.ok ? "empty" : r.text.slice(0, 60) });
      return void say("I couldn't get a new angle on that one. Tell me the exact spot that's confusing.").then(() => setBubble(null));
    }
    const fresh = r.lesson.steps;
    const L2: MiloLesson = { ...(multi ? { ...L, intro: r.lesson.intro } : r.lesson), steps: spliceRetry(L.steps, plan, part, fresh) };
    const plan2 = replanAfterRetry(plan, part, fresh.length);
    await lookRef.current(m, req, null, spoken, { preset: { ok: true, lesson: L2, box: whole, others: [], plan: plan2, area: false, label: "" }, startPart: multi ? part : 0, retry: true, inQueue: !!problemQ.current });
  };
  /** Homework steering said out loud: the answer to "teach it, or do it?", "explain it differently", and
   *  "next" / "go back" / "repeat that" / "just do part B". True when it was one of those. */
  const homeworkRoute = (text: string, spoken: boolean, oa: ReturnType<OpeningAsk["route"]>, sure: boolean): boolean => {
    // "teach it" / "do it for me" answers his question. Saying the same ask again just gets the question again:
    // do mode starts only from an explicit do phrase or the "Do it and show my work" button.
    if (oa?.kind === "mode") {
      bb("route_instant", { text, kind: "homework_open_answer", mode: oa.mode });
      chipsRef.current = null;
      setOffer(null);
      setMode(oa.mode);
      void lookRef.current(oa.mode, oa.said, null, spoken);
      return true;
    }
    if (oa?.kind === "repeat") {
      bb("route_instant", { text, kind: "homework_open_repeat" });
      void say(oa.say).then(() => setBubble(null));
      return true;
    }
    if (!lessonRef.current) return false;
    // "Want me to walk through it?" (after a second wrong answer): yes = a new explanation of the part. Only a short
    // reply while the offer is open (lessonDecider.walkReply, W2 round 4): "yes but why is it three days" is a question.
    const wk = walkRef.current;
    const wr = walkReply(text, wk.open && Date.now() - wk.at < 90e3);
    if (wr) {
      const yes = wr === "yes";
      bb("route_instant", { text, kind: "walk_through", yes });
      walkRef.current = NO_OFFER;
      chipsRef.current = null;
      setOffer(null);
      if (yes) void reexplain(spoken);
      else void say("Okay. Ask me about any step.").then(() => setBubble(null));
      return true;
    }
    const wa = workedAsk.current;
    const wr2 = walkReply(text, !!wa && Date.now() - wa.at < 90e3); // (the same short-reply rule as the walk-through)
    if (wr2) {
      const yes = wr2 === "yes";
      bb("route_instant", { text, kind: "worked_example", yes });
      workedAsk.current = null;
      chipsRef.current = null;
      setOffer(null);
      if (yes) void reexplain(spoken, true);
      else void say("Okay. Tell me which bit is confusing and I'll take just that.").then(() => setBubble(null));
      return true;
    }
    // thinking talk while his check question waits ("let me think", "hmm", "one sec"): nothing at all, decided on
    // this Mac with no router call (lessonDecider.decideOnMac, W2 round 4)
    if (awaitingRef.current.on) {
      const st0 = lessonState();
      const mac = st0 ? decideOnMac(text, st0, sure) : null;
      if (mac?.do === "none") {
        bb("route_instant", { kind: "lesson_thinking", chars: text.length });
        return true;
      }
      // (W2 round 9: a line he can't take as the answer with no name, "no, it loses money", is never dropped in
      // silence: he says his one line on this Mac, and nothing more happens. Never the router)
      if (mac?.do === "say") {
        bb("route_instant", { kind: "lesson_say_on_mac", chars: text.length });
        void say(mac.say).then(() => setBubble(null));
        return true;
      }
    }
    // only while a lesson is up: with none, "next" and "what do you mean" are ordinary words (and start no look)
    const ls = lessonSays(text);
    if (ls?.kind === "reexplain") {
      bb("route_instant", { text, kind: "reexplain" });
      void reexplain(spoken);
      return true;
    }
    if (ls?.kind === "nav" && partCtl.current) {
      bb("route_instant", { text, kind: "lesson_nav", nav: ls.nav.kind });
      partCtl.current.nav(ls.nav);
      return true;
    }
    return false;
  };
  const routeNow = (text: string, spoken: boolean, sure: boolean) => {
    unasked.current = false; // (they asked for something: out loud again, as they like it)
    // "Want me to open it?" is answered by the very next line, or it is over
    const mayOpen = guideOpen.current && Date.now() - guideOpen.current.at < 60e3 ? guideOpen.current.place : null;
    guideOpen.current = null;
    const typedHome = fromHome.current;
    // the conversation moved on: a spoken "what's due" still waiting on D2L ends without another word
    radarAskRef.current?.moved();
    radarAskRef.current = null;
    // (surely the student's: typed, clicked, push-to-talk or "Milo" heard. Only such a line may show or type the
    // answer, W2 round 7. W2 round 9: captured when the line was accepted (routeRef) and passed in; it is put back
    // as the live trust first, so what reads that below sees this line's own)
    turnTrusted.current = sure;
    const sureTurn = sure ?? (!spoken || turnTrusted.current);
    // (W2 round 16b) While he waits, a line that is not surely the student's and reads as his answer goes ONLY to
    // grading: none of the roads below (email, flag, name, lock-in, Home base's echo, ...) ever runs on it. Room talk
    // such as "email my professor" can read as an answer. Trusted lines go on as before.
    // (W2 round 17) A line handle took as his wait answer carries that decision here (waitAnswerCall, set for this
    // one call by routeRef's own road for it): graded on its own words and nothing else, even if the wait ended while
    // it queued. No re-parse decides it, no live read of the wait.
    const carriedWaitAnswer = waitAnswerCall.current;
    waitAnswerCall.current = false;
    if (carriedWaitAnswer) {
      const a = parse(text, { inLesson: true, awaitingAnswer: true, pendingAsk: openAsk(), ...answerCtx(true), trusted: false });
      bb("route_instant", { kind: "wait_answer_only", chars: text.length }); // (never the words)
      return gradeAnswer(a.kind === "answer" && a.text ? a.text : text, spoken);
    }
    // (the old check, kept only for a line that carried no flag: routeNow called on another road)
    if (!sureTurn && lessonRef.current && awaitingRef.current.on) {
      const a = parse(text, { inLesson: true, awaitingAnswer: true, pendingAsk: openAsk(), ...answerCtx(true), trusted: false });
      if (a.kind === "answer") {
        bb("route_instant", { kind: "wait_answer_only", chars: text.length }); // (never the words)
        return gradeAnswer(a.text, spoken);
      }
    }
    // "Is it practice, or does your teacher allow AI on it?": their answer, only from a line that is surely theirs
    if (testAsked()) {
      const w = testReply(text.replace(/ \(for [^()]+\)$/, ""));
      if (w && !sureTurn) return tapForMe();
      if (w) return answerTest(w, spoken);
      if (sureTurn) testAsk.current = null; // (they went on to something else. Talk in the room is not them going on)
    }
    // Their word was for that quiz. Something else asked meanwhile, and one he never got to work on is asked about again.
    if (testOk.current && sureTurn && text !== testOk.current.text && !asksToTake(text) && !/\b(?:fill|answers?|solve|finish|complete|do (?:it|this|these|them|the rest|all|number|questions?)|go on|go ahead|keep going|next|continue|started?|ready)\b/i.test(text)) (testOk.current = null), window.milo.setContext?.({ testWord: "over" });
    // his "teach it, or do it?" question: an answer picks the mode; any other request ends the question
    // (a "do it" that could be anyone near the mic re-asks: do mode only from a sure line or the button)
    const openAnswer = opening.current.route(text, Date.now(), !spoken || turnTrusted.current);
    lastAsk.current = text;
    turns.current = noteAsk(turns.current, text, Date.now());
    // a set of problems is waiting on them: "next", "do the rest", "stop", or (when asked) "all" / "one at a time"
    {
      const q = problemQ.current;
      if (q?.waiting) {
        const t = text.toLowerCase();
        const v = q.choosing ? (/\b(one at a time|one by one|each one|stop after|wait|continue|next|go ahead|start)\b/.test(t) ? "one" : /\b(all|nonstop|non-stop|every|straight through|the whole|them all)\b/.test(t) ? "all" : null) : queueVoice(text);
        if (v) {
          bb("route_instant", { text, kind: "problem_set", v });
          if (v === "one" || v === "all") return void startProblems(q, v === "all");
          if (v === "stop") return void ((problemQ.current = null), setOffer(null), say("Okay, stopping here.").then(() => setBubble(null)));
          if (v === "nonstop") q.nonstop = true;
          return problemsGo(q.i + 1);
        }
      }
    }
    // a homework lesson is up (or he just asked "teach it, or do it?"): next / go back / repeat / part B / explain it differently
    if (homeworkRoute(text, spoken, openAnswer, sureTurn)) return;
    // the paper panel is waiting: "accept" / "keep it" writes it, "cancel" closes it
    if (paperRef.current?.phase === "review") {
      const a = text.trim().toLowerCase().replace(/^(?:hey |ok |okay )?milo[,.!]?\s*/, "");
      if (keepsChanges(a)) {
        bb("route_instant", { text, kind: "paper_accept" });
        return void paperAccept();
      }
      if ((/^(?:no|nope|cancel|never ?mind|close(?: it| that| this)?|don'?t|forget it|stop)\b/.test(a) && a.split(/\s+/).length <= 6) || parseAnswer(a) === "no") {
        bb("route_instant", { text, kind: "paper_cancel" });
        paperRun.current++; // (another read of it on its way opens nothing)
        setPaper(null);
        return void say("Okay, I left your paper as it was.").then(() => setBubble(null));
      }
      if (/^(?:save|export)\b.*\bword\b/.test(a)) return void paperExport("word");
      if (/^(?:save|export|make)\b.*\bgoogle\b/.test(a)) return void paperExport("google");
    }
    // Right after a worksheet: "you missed 7 and 8", "number 4 is wrong", "you didn't put my name" = go back over it
    if (Date.now() - sweepDoneAt.current < 15 * 60e3 && /\b(didn'?t|did not|missed|forgot|skipped|wrong|incorrect|look (back|over)|go back|fix|redo|again)\b/i.test(text) && /\b(number|question|name|answer|blank|\d+|those|them|it)\b/i.test(text)) {
      // (it fills the sheet again: only from a sure line. W2 round 9)
      if (!sureTurn) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));
      bb("route_instant", { text, kind: "sweep_redo" });
      void runSweep(true, true);
      return;
    }
    // "Do this quiz", "take my exam for me": he asks first (theirTest.ts; main holds the same line on the page itself). Their word
    // can be in the line itself: "do this quiz, it's practice"
    if (asksToTake(text)) {
      const w = testWord(text);
      if (w === "ok" && sureTurn) (window.milo.setContext?.({ testWord: "ok" }), (testOk.current = { at: Date.now(), text, item: "" }));
      else if (w === "no" || !takesWord() || otherTest(text)) return bb("route_instant", { kind: "their_test" }), w === "no" ? answerTest("no", spoken) : (window.milo.setContext?.({ testWord: "over" }), theirsAlone(IS_IT_REAL));
    }
    // His last answer ran out of room and said so: "go on" is the rest of it
    if (!lessonRef.current && asksForRest(text, lastReply.current)) return bb("route_instant", { kind: "rest_of_answer" }), void chat("Go on: write the rest, from exactly where you stopped.", spoken);
    // Aevos itself: "go to criminal justice and start a new chat". He goes there, in one step, on this Mac. (Before
    // anything that would read it as a computer task: Dec 28, it went to D2L in Chrome.)
    {
      const asked = aevosAsk.current, home = fromHome.current;
      aevosAsk.current = null;
      const d = { classes: aevosClasses.current, chats: savedChats() };
      const open = asked && Date.now() - asked.at < 60e3 ? asked : null, said = open?.go ?? null;
      const last = spoken && aevosLast.current && Date.now() - aevosLast.current.at < 20e3 ? aevosLast.current.go : null;
      if (newBaseRef.current && last && onlyWaits(text)) return void ((aevosAsk.current = asked), progress.current.answered(), setMood("idle")); // ("and wait there for me": he is there)
      if (open?.one && /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead)(?: please)?[\s.!]*$/i.test(text.trim())) return void ((chipsRef.current = null), setOffer(null), open.one());
      const no = !!said && /^(?:no|nope|nah|never ?mind|cancel|stop|forget it|none(?: of them)?)[\s.!]*$/i.test(text.trim());
      const go = no || !newBaseRef.current ? null : aevosLocal(text, d.classes, { inHome: home || homeFront.current }) ?? (said && pickSpoken(text, chipsRef.current?.options ?? []) < 0 ? answerGo(said, text, d) : null);
      if (no || go) {
        if (said) (chipsRef.current = null), setOffer(null);
        if (!home) homeQuietUntil.current = 0; // (said out loud: answered out loud)
        fromHome.current = false;
        if (!go) return void aevosSay("Okay.", home).then(() => setBubble(null));
        return void goAevos(joined(go, last), text, spoken, sureTurn, undefined, undefined, open ?? undefined);
      }
    }
    // Home base shows what you said to the frog; typed there = answered quietly there, spoken = out loud
    if (!fromHome.current) {
      window.milo.home.echo("heard", text);
      homeQuietUntil.current = 0;
    }
    fromHome.current = false;
    // "Is there a lecture listener?", "how do I use Write Like Me?", "what can you do?": answered from the guide to Aevos
    // (src/main/aevosGuide.ts), with no AI, so it is always right. Anything looser goes to his chat, which is given the guide.
    if (newBaseRef.current) {
      if (mayOpen && /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go ahead|open it)(?: please)?[\s.!]*$/i.test(text.trim())) return void goAevos({ place: mayOpen }, text, spoken, sureTurn);
      const e = guideFor(text), all = !e && asksWhatHeDoes(text);
      if (e || all) {
        const place = all ? ("tools" as const) : e?.place;
        const line = `${all ? CAN_DO : guideSays(text, e!, spoken || Date.now() >= homeQuietUntil.current)}${place ? (all ? " Want me to open All tools?" : " Want me to open it?") : ""}`;
        if (place && !typedHome) guideOpen.current = { place, at: Date.now() };
        bb("route_instant", { kind: "guide", about: e?.id ?? "all" });
        setMessages((m) => [...m, ...(spoken || typedHome ? [{ role: "user" as const, content: text, at: Date.now() }] : []), { role: "assistant", content: line, at: Date.now() }]); // (so "how do I stop it?" next is about this)
        return void say(line, { full: true }).then(() => setBubble(null));
      }
      if (mayOpen && /^(?:no|nope|nah|not now|no thanks|never ?mind)[\s.!]*$/i.test(text.trim())) return void say("Okay.").then(() => setBubble(null));
      // a paper, slides, a spreadsheet: made here, or the one that is here changed (makeAsk.ts)
      if (filesHere(text, spoken, sureTurn, typedHome)) return;
      // where it should end up: on the screen they have open, in the chat, in their notes
      if (guideWaits(text, spoken) || landHere(text, spoken, sureTurn, typedHome)) return;
    }
    // studying a document section by section: "move on", "lab 3", "go back", "teach me lab 2 on my study guide"
    if (studyRoute(text)) return;
    const dstate: DecideState = { kitOpen: (kitApp as DecideState["kitOpen"]) ?? null, researchOpen: !!researchQ, toolOpen: !!tool, lessonOpen: !!lessonRef.current, hasLastAnswer: !!lastAnswer() };
    // "Which class was that?" -> "stats": file it there (and learn the time slot for next week)
    if (lectureClassAsk.current && Date.now() - lectureClassAsk.current.at < 120e3) {
      const ask = lectureClassAsk.current;
      lectureClassAsk.current = null;
      if (!/^(no|nope|never ?mind|skip|i don'?t know)\b/i.test(text.trim())) {
        endAnswer("class");
        void window.milo.lecture.file(ask.id, text).then((name) =>
          say(name ? `Filed under ${name}. I'll remember this time slot.` : "I don't know that class. You can move the notes in your Notes app.").then(() => setBubble(null))
        );
        return;
      }
    }
    if (PICK_AREA.test(text.trim())) {
      bb("route_instant", { text, kind: "pick_area" });
      progress.current.answered(); // (dragging the box is their turn: "Thinking it over" over it made no sense)
      setChatOpen(false);
      const snap = !spoken && /^let me pick an area$/i.test(text.trim()); // Snap and Solve in Home base; said any other way he asks what to do with it
      if (snapFor.current && Date.now() - snapFor.current.at > 5000) snapFor.current = null; // (this box was not asked for on a class page)
      setPicking({ solve: snap, fromHome: snap && newBaseRef.current && Date.now() < homeQuietUntil.current });
      return;
    }
    if (CLEAR_AREA.test(text.trim())) {
      bb("route_instant", { text, kind: "clear_area" });
      void window.milo.areaSet(null);
      say("Okay, I'll look at your whole window again.").then(() => setBubble(null));
      return;
    }
    {
      const lc = lectureCommand(text);
      // (it turns the mic on: never from a line that could be anyone in the room)
      if (lc?.do === "start") return void (sureTurn ? startLecture(lc.course || text) : say("Say “Milo, listen to my lecture” and I'll start.").then(() => setBubble(null)));
      if (lc?.do === "stop" && recRef.current) return void stopLecture();
    }
    if (/^(open|show|go to|pull up)( my| the)? (home|home ?base|dashboard)$/i.test(text.trim().replace(/[.!?]+$/, ""))) {
      void window.milo.home.open();
      say("Opening Aevos.").then(() => setBubble(null));
      return;
    }
    if (offerAnswer(text)) return;
    // Milo's buttons are up ("help me with bio" → three choices): "the first one" / "quiz me" picks one
    const chips = chipsRef.current;
    if (chips) {
      chipsRef.current = null;
      const i = pickSpoken(text, chips.options);
      if (i >= 0) return pickOffer(chips.options[i]);
      setOffer(null); // they said something else: drop the buttons and do that
    }
    // "What's it about?" -> "the french revolution"
    // (a whole new "write a paper on X" is its own request, not the topic of the last one)
    if (paperTopic.current && parse(text, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind === "paper") paperTopic.current = null;
    if (paperTopic.current && Date.now() - paperTopic.current.at < 90e3 && text.trim().length > 2 && !/^(no|nope|never ?mind|cancel|stop)\b/i.test(text.trim())) {
      const base = paperTopic.current.base;
      endAnswer("topic");
      void startPaper(`${base} on ${text.trim().replace(/^(it'?s |about |on )/i, "")}`);
      return;
    }
    if (feedAnswer(text)) return;
    if (/^(set ?up|turn on|make) (my |the )?(calendar )?(backup|calendar link|calendar feed)\b/i.test(text.replace(/[.!?]+$/, "").trim()) && portal) {
      void setUpFeed(portal);
      return;
    }
    if (fastDecide(text, dstate)?.do === "flag") {
      // Flag the log (for Jake) AND open the feedback box with their words, so they can add what happened.
      flagNow(text);
      setFeedback(text.replace(/^\W*(flag (that|this|it)|that was (wrong|bad|weird|a bug|broken)|log (that|this)|report (a |that |this )?bug|bug report|that'?s a bug)\b[\s:,.-]*(that )?/i, "").trim());
      return;
    }
    // "That's wrong" / "you got that wrong, it's 42": report Milo's last reply (the card asks before anything is sent)
    {
      const w = wrongPhrase(text);
      if (w) {
        const ex = lastExchange();
        bb("wrong_report_open", { via: spoken ? "voice" : "typed", found: !!ex, withCorrection: !!w.correction });
        if (!ex) return void say("I haven't answered anything yet to report.", { aside: true }).then(() => setBubble(null));
        setWrong({ exchange: ex, correction: w.correction });
        say(w.correction ? "Sorry about that. Check it and hit send." : "Sorry about that. Want to add what it should be? Then hit send.", { aside: true }).then(() => setBubble(null));
        return;
      }
    }

    // "Undo that": Milo's own undo when he just did something undoable (3 min); otherwise ⌘Z in the app in front.
    {
      const ut = text.toLowerCase().replace(/[.!?]+$/, "").trim();
      const always = /^(undo what you (just )?did|take (that|it) back|cancel what you (just )?did)$/.test(ut);
      if (always || /^undo( that| it| this| the last (thing|one))?$/.test(ut)) {
        void (async () => {
          // still doing the thing they want undone ("open calculator… undo that"): let it finish first
          for (let i = 0; i < 40 && workingRef.current; i++) await new Promise((r) => setTimeout(r, 250));
          return window.milo.activity.list();
        })().then((list) => {
          const recent = list.find((e) => e.canUndo && Date.now() - e.at < 3 * 60e3);
          bb("undo_choice", { milo: !!(recent || always) });
          if (recent || always) runUndo();
          else runTask(text, spoken); // their own undo (⌘Z)
        });
        return;
      }
    }

    // Lock-in: unmistakable starts and stops, no AI call needed.
    {
      const lt = text.toLowerCase().replace(/[.!?]+$/, "").trim();
      if (lockOn) {
        if (/^(stop|end|cancel|quit|finish|kill)( the| this| my)?( lock[- ]?in| focus( mode| session)?| session| studying| pomodoro)?$|^(i'?m|we'?re) (done|finished)( studying| here| for (now|today))?$|^unlock( me)?$|^that'?s (it|enough)( for (now|today))?$/.test(lt)) {
          lockRef.current?.stop("voice");
          return;
        }
        if (/\b(how (much|long)|what'?s the) (time )?(is )?(left|remaining|to go)\b|\bhow long (do i have|until|till|left)\b|\btime left\b/.test(lt)) {
          const left = lockRef.current?.timeLeftText();
          say(left ? `${left} left. You've got this.` : "Almost done.").then(() => setBubble(null));
          return;
        }
      }
      if (LOCKIN_START.test(lt)) {
        setChatOpen(false);
        if (lockOn) {
          say("We're already locked in.").then(() => setBubble(null));
          return;
        }
        const p = parseLockIn(lt);
        bb("route_instant", { text, kind: "lockin", minutes: p.minutes, topic: p.topic });
        lockRef.current?.start(p.minutes ?? 25, p.topic);
        return;
      }
    }
    if (jobVoice(text)) return;
    if (googleVoice(text)) return;
    // Grade forecaster: "what do I need on the final for a B in stats?"
    const fc = parseForecast(text);
    if (fc) {
      const course = fc.course || lastForecastCourse.current;
      if (!course) {
        say("Which class? Say it like: what do I need on the final for a B in stats.").then(() => setBubble(null));
        return;
      }
      lastForecastCourse.current = course;
      hush();
      setMood("looking");
      setBubble("Checking your grades…");
      void window.milo.forecast({ course, letter: fc.letter, exam: fc.exam, portal }).then((r) => {
        setMood(r.ok ? "happy" : "thinking");
        say(r.text).then(() => setBubble(null));
      });
      return;
    }
    // Milo's gradebook: syllabus weights + scores you tell him
    const sc = parseScore(text);
    if (sc) {
      const course = sc.course || lastForecastCourse.current;
      if (!course) {
        say(`Which class was that? Say it like: I got an 85 on the midterm in stats.`).then(() => setBubble(null));
        return;
      }
      lastForecastCourse.current = course;
      void window.milo.gradeScore({ course, name: sc.name, earned: sc.earned, possible: sc.possible }).then((r) => {
        setMood("happy");
        say(r.text).then(() => setBubble(null));
      });
      return;
    }
    const syl = parseSyllabus(text);
    if (syl) {
      const course = syl.course || lastForecastCourse.current;
      if (course) lastForecastCourse.current = course;
      hush();
      setMood("looking");
      setBubble("Reading your syllabus…");
      void window.milo.syllabus(course).then((r) => {
        setMood(r.ok ? "happy" : "thinking");
        say(r.text).then(() => setBubble(null));
      });
      return;
    }
    // "what's the late policy in geology": answered from the syllabus itself (main reads it from D2L)
    if (portal && asksSyllabus(text)) return void askClasses(text);
    const gn = parseGradeNow(text);
    if (gn && portal) return void askClasses(text); // real D2L data: the grade, plus what's behind it
    if (gn) {
      lastForecastCourse.current = gn.course;
      void window.milo.gradeNow(gn.course, portal).then((r) =>
        say(r.text).then(() => {
          setBubble(null);
          if (r.signin) void fixD2l();
        })
      );
      return;
    }
    const fw = parseFinalWeight(text);
    if (fw) {
      const course = fw.course || lastForecastCourse.current;
      void window.milo.finalWeight(course, fw.weight).then((ok) => say(ok ? `Got it, the ${fw.exam} is ${fw.weight} percent. Ask me again what you need.` : "Ask me what you need on the final first, then tell me what it's worth.").then(() => setBubble(null)));
      return;
    }
    // Exam-proof mode: "make me a practice midterm for stats"
    const ex = parseExam(text);
    if (ex) {
      void startExam(ex.kind, ex.course);
      return;
    }
    // "connect my calendar": any school's calendar feed into the deadline radar
    if (/^(?:hey milo,?\s*)?(?:connect|add|link|hook up|set up)\s+(?:my\s+)?(?:school\s+|class\s+|canvas\s+|d2l\s+|blackboard\s+|moodle\s+)?(?:calendar|calendar feed|feed|deadlines)\b/i.test(text.trim())) {
      void connectFeed();
      return;
    }
    // "my student ID is 1234567": saved on this Mac, filled into forms for you
    const fact = parseProfileFact(text);
    if (fact) {
      void window.milo.profileSet({ [fact.key]: fact.value });
      bb("profile_saved", { key: fact.key });
      setMood("happy");
      say(`Got it, I'll remember your ${profileLabel(fact.key).toLowerCase()} and fill it in for you.`).then(() => setBubble(null));
      return;
    }
    if (isFinishPaper(text)) {
      bb("route_instant", { text, kind: "finish_paper" });
      void finishPaperRef.current();
      return;
    }
    // "Milo, remember my favorite study spot is the common area": saved right now, not "someday"
    const rem = parseRemember(text);
    if (rem) {
      void window.milo.remember(rem);
      bb("route_instant", { text, kind: "remember" });
      setMood("happy");
      say("Got it, I'll remember that.").then(() => setBubble(null));
      return;
    }
    // "Update Milo" / "restart to update"
    if (updateReady && /^(update( yourself| milo)?|restart( to update| and update)?|install( the)? update|get the update)$/.test(text.toLowerCase().replace(/[.!?]+$/, "").trim())) {
      bb("route_instant", { text, kind: "update_install" });
      say("Updating. Back in a few seconds.").then(() => window.milo.updateInstall());
      return;
    }
    // "Run setup again"
    if (/^(run|redo|restart|open|start|do)( the| my)? (setup|onboarding)( again)?$|^set me up( again)?$/.test(text.toLowerCase().replace(/[.!?]+$/, "").trim())) {
      try {
        localStorage.setItem("milo.setupStep", "hi");
      } catch {
        /* ignore */
      }
      setSetup(true);
      return;
    }
    // Deadline radar: "what's due this week", "check D2L", "start the next one"; on its card: "start it", "later".
    {
      const rv = parseRadar(text, !!radarViewRef.current);
      if (rv) {
        bb("route_instant", { text, kind: "radar", ...rv });
        if (rv.do === "list") askRadar(rv.days);
        else if (rv.do === "scan") {
          setBubble("Checking D2L…");
          scanRadar((ok) => (ok ? showRadarList(Infinity) : startBrief(true)));
        } else if (rv.do === "start_first") startFromRadar();
        else if (rv.do === "do_first") {
          // "do the entire thing for me" with the due list up: that assignment, done for them (never submitted)
          const item = radarViewRef.current?.rows[0]?.item ?? upcoming(radarRef.current, Date.now())[0];
          setRadarView(null);
          if (!item) askRadar(Infinity);
          else {
            bb("radar_start", { title: item.title, course: item.course, how: "do" });
            void doItForMe({ title: item.title, course: item.course, due: item.due });
          }
        }
        else {
          setRadarView(null);
          say("Okay. I'll remind you.").then(() => setBubble(null));
        }
        return;
      }
    }
    // "Start my stats homework" / "pick up my bio lab", and the plan's own words ("next", "do this step with me").
    {
      if (planVoice(text, spoken)) return;
      const hw = parseHomework(text);
      if (hw?.kind === "start") {
        bb("route_instant", { text, kind: "homework", target: hw.target, here: hw.here });
        void startHomework(text, spoken, hw);
        return;
      }
      if (hw?.kind === "resume") {
        bb("route_instant", { text, kind: "homework_resume" });
        void resumeHomework(text);
        return;
      }
    }
    // "Go to my math tab": a class tab in Milo's own apps, never a Mac app called "Math Tab".
    if (kitRef.current?.gotoClass(text)) {
      bb("route_instant", { text, kind: "class_tab" });
      return;
    }
    // Unmistakable commands for the open Milo app ("next", "the answer is 5", "box plot").
    if (kitApp && kitRef.current?.voice(text)) return;

    if (quiz && quizRef.current?.active()) {
      const t = text.toLowerCase().trim().replace(/[.!?]+$/, "");
      if (/^(end|stop|quit|exit|close)( the)? quiz$|^(i'?m )?done$/.test(t)) return closeQuiz();
      if (/^(next|next question|continue|go on|okay next)$/.test(t)) return quizRef.current.next();
      const letter = t.match(/^(?:(?:the )?answer is |it'?s |i (?:think|say|pick|choose) |option |letter )?(a|b|c|d)\b/);
      if (letter) return quizRef.current.answer("abcd".indexOf(letter[1]));
      const ch = quizRef.current.choices().map((c) => stripMath(c).toLowerCase());
      const hit = ch.findIndex((c) => c && (t.includes(c) || (c.length > 3 && c.includes(t))));
      if (hit >= 0) return quizRef.current.answer(hit);
    }
    const om = text.toLowerCase().match(/^(?:open|show|launch|pull up|bring up)\s+(?:my\s+)?(.+?)(?:\s+(?:tool|app))?$/);
    if (om) {
      const words = om[1].split(/\s+/).filter((w) => w.length > 2);
      const hit = tools.find((t) => words.length && words.every((w) => t.title.toLowerCase().includes(w)));
      if (hit) {
        openTool(hit);
        return;
      }
    }
    const fv = text.toLowerCase().match(/^(?:use |switch to |turn on )?(?:the )?(free|natural|normal|good|mac|built[- ]in) voice(?: on| mode)?$/);
    if (fv) {
      const on = /free|mac|built/.test(fv[1]);
      setFree(on);
      say(on ? "Free voice on. I'm using your Mac's voice now." : "Natural voice on.").then(() => setBubble(null));
      return;
    }
    const nm = text.match(/^(?:call me|my name is|my name's|i'?m called)\s+([a-z][a-z' -]{0,30})$/i);
    // ("call me when it's done", "call me later": not a name)
    if (nm && nm[1].trim().split(/\s+/).length <= 3 && !/\b(?:when|if|once|after|before|later|back|at|in|on|tomorrow|tonight|today|now|an?|the|it|this|that|please|maybe|crazy|not)\b/i.test(nm[1])) {
      const n = nm[1].trim().replace(/\b\w/g, (c) => c.toUpperCase());
      setNameState(n);
      say(`Got it, ${n}.`).then(() => setBubble(null));
      return;
    }

    // The few instant decisions (all unit-tested in tests/decide.test.ts). Anything else: the brain decides.
    // "Close the calculator app", "quit the whole Chrome", "open Spotify", "switch to Dictionary": unmistakable,
    // so straight to the native action. (The AI router once read "close the X app" as "close Milo's panel".)
    {
      const qp = quickPlan(text);
      const own = /^(sketch|sheet|planner|study|pocket|notebook|research|chat|milo|lock ?in|plan|radar)$/i;
      const mine = fastDecide(text, dstate); // "open notes" / "open excel" are Milo's own Notes and Sheet: those win
      if (
        (!mine || mine.do === "shortcut") &&
        qp.steps.length &&
        !qp.rest &&
        qp.steps.every((st) => (st.kind === "quit" || st.kind === "app") && !own.test(st.app))
      ) {
        bb("route_instant", { text, kind: "quick_app", steps: qp.steps.map((st) => `${st.kind}:${"app" in st ? st.app : ""}`) });
        void runTask(text, spoken);
        return;
      }
    }
    const f = fastDecide(text, dstate);
    if (f) bb("route_instant", { text, ...f });
    switch (f?.do) {
      case "kit_menu":
        if (newBaseRef.current) return void canDo(); // (Aevos is more than his six small apps)
        setRingOpen(true);
        say("Here's what I can open.").then(() => setBubble(null));
        return;
      case "classes":
        kitRef.current?.setupClasses(f.text);
        return;
      case "hold":
        kitRef.current?.hold();
        return;
      case "drop":
        kitRef.current?.drop(f.target);
        return;
      case "save_notes":
        kitRef.current?.saveToNotes(lastAnswer());
        return;
      case "open_kit":
        openKitVia(f.app as KitApp, f.request ?? "", { via: spoken ? "voice" : "typed", sure, spoken });
        return;
      case "close_chrome_then":
        runTask("close this Chrome tab", spoken).then(() => routeAgain(f.rest, spoken, sureTurn));
        return;
      case "close_own":
        if (kitApp) kitRef.current?.close();
        else if (tool) closeTool();
        else closeResearch();
        if (f.then) setTimeout(() => routeAgain(f.then!, spoken, sureTurn), 400);
        return;
      case "resize":
        setRpSize(f.size);
        return;
      case "shortcut":
        runTask(text, spoken);
        return;
    }
    const inLesson = !!lessonRef.current;
    const awaitingAnswer = inLesson && awaitingRef.current.on;
    // (trusted: a question about the work with a stop word in it is answered while he waits, W2 round 8)
    const intent = parse(text, { inLesson, awaitingAnswer, pendingAsk: openAsk(), ...answerCtx(awaitingAnswer), trusted: sureTurn });
    // They moved on to something else: a later "sure" or "send it" is not about his old question.
    if (intent.kind !== "yes" && intent.kind !== "no") pendingTask.current = null;
    const nb = notebookRef.current;
    /** A look in do mode while a lesson is up (a new picture of the screen, the problem worked and its answer shown):
     *  only from a sure line. With no name, "do number 5 for me" with the router down became a goto in do mode, and
     *  the router's "look" in do mode went the same way (W2 round 8). */
    const doLookNoName = (m: string | undefined) => !!lessonRef.current && !sureTurn && m === "do";
    // "Research X and report back", "5 sources on X", "open a tab and look up X": his research, never screen clicks
    if (!inLesson && !researchQ && sureTurn && ["chat", "task", "research", "chain"].includes(intent.kind) && findingOf(text)) {
      bb("route_instant", { text: text.slice(0, 160), kind: "research", report: findingOf(text)!.report });
      lastFeature.current = "research";
      return void work(text, spoken);
    }
    // Unmistakable commands run right away. Everything else: the router decides, knowing what's open.
    if (!isSure(intent, text, inLesson)) {
      setMood("thinking");
      const r0 = Date.now();
      getRoute(text).then((rt) => {
        bb("route_ai", { text, ...rt, waitedMs: Date.now() - r0, keywordGuess: intent.kind });
        // A lesson is open: the lesson door decides first (src/main/lessonDecider.ts), with the router's answer or
        // without one. Dec 8 review: with the router slow or down the keyword guess ran, so a question that
        // mentioned a part became a move, and one that guessed "look" replaced the lesson. (A guess that is plainly
        // something else, like a task or research, keeps its own fallback.)
        if ((!rt.failed || ["chat", "goto", "mode", "look"].includes(intent.kind)) && lessonDoor(text, spoken, rt.failed ? null : rt, intent, sureTurn)) return;
        if (rt.failed) {
          // the router didn't answer in time: never operate the computer on a keyword guess (Nov 30: it typed a
          // study request into ChatGPT). Safe guesses run; anything that would click or type asks first.
          if (intent.kind === "task" || intent.kind === "chain") {
            bb("route_failed_ask", { text, guess: intent.kind });
            setMood("idle");
            return void say("Sorry, I missed that. Can you say it one more time?").then(() => setBubble(null));
          }
          return runIntent(intent.kind === "chat" ? { kind: "chat", text } : intent);
        }
        if (rt.kind === "look" && doLookNoName(rt.mode ?? lessonModeRef.current)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        applyRoute(rt, text, spoken, intent, sureTurn);
      });
      return;
    }
    bb("route_instant", { text, kind: intent.kind });
    runIntent(intent);
    function runIntent(intent: Intent) {
    lastFeature.current = intent.kind;
    switch (intent.kind) {
      case "hush":
        stopRun.current++; // an explicit "stop": an answer still being written is dropped
        stopHere();
        return;
      case "task":
        void work(intent.task, spoken);
        return;
      case "research":
        {
          const find = findingOf(text);
          startResearch(find?.question ?? intent.question, spoken, false, find ?? undefined);
        }
        return;
      case "sweep":
        if (areaAll(text)) return;
        // (fills in the whole sheet: only from a sure line, lesson up or not. W2 round 9)
        if (!sureTurn) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));
        runSweep(intent.show ? false : intent.fill ? true : undefined);
        return;
      case "build":
        startBuild(intent.request);
        return;
      case "watch":
        setWatch(intent.on);
        return;
      case "checkwork":
        checkWorkNow();
        return;
      case "quiz":
        startQuiz(intent.focus);
        return;
      case "brief":
        // "what's due…" is a radar question: answered instantly from D2L's data, not the slow page read
        if (/\b(due|deadline|homework|assignment|coming up)\b/i.test(text)) askRadar(askedDays(text) ?? 14);
        else startBrief(spoken);
        return;
      case "chain":
        runChain(intent.steps, spoken, sureTurn);
        return;
      case "paper":
        void startPaper(intent.text);
        return;
      case "edit_paper":
        if (discussion && followsUpDraft(intent.text)) return void startDiscussion(intent.text); // the open draft, not a doc
        void startEdit(intent.text);
        return;
      case "cite":
        void startEdit(intent.text); // sources live in the doc agent now (real sources, exact citations, undoable)
        return;
      case "cite_page":
        void startCitePage(intent.text);
        return;
      case "discussion":
        void startDiscussion(intent.text);
        return;
      case "classes":
        void askClasses(intent.text);
        return;
      case "reading":
        void startReading(intent.text);
        return;
      case "feedback":
        setFeedback(intent.text);
        say(intent.text ? "Got it. Check it and hit send." : "What happened? Type it and I'll send it to Jake.").then(() => setBubble(null));
        return;
      case "handle":
        void handleThis(text);
        return;
      case "d2lclass":
        void window.milo.d2lOpenClass(portal, intent.course, intent.page).then((r) => say(r.text).then(() => setBubble(null)));
        return;
      case "week":
        try {
          localStorage.setItem("milo.openWeek", String(Date.now()));
        } catch {
          /* ignore */
        }
        void window.milo.home.open().then(() => window.setTimeout(() => window.milo.home.echo("week", {}), 400));
        say("Looking at your whole week. It's in Aevos.").then(() => setBubble(null));
        return;
      case "home":
        void window.milo.home.open();
        say("Opening Aevos.").then(() => setBubble(null));
        return;
      case "activity":
        setActivityOpen(true);
        window.milo.activity.say().then((t) => say(t)).then(() => setBubble(null));
        return;
      case "undo":
        runUndo();
        return;
      case "resume": {
        const r = resumeRef.current;
        resumeRef.current = null;
        // "continue" re-runs the last real request, never itself (Nov 30: it looped 3,600 times in a second)
        const prev = lastCommand.current;
        if (r) r();
        // (a lesson is open and there is no place to pick up: say so. Replaying the last request here asked for
        // the same problem again, which started the lesson over from part A.)
        else if (lessonRef.current && planRef.current) say(NOTHING_TO_RESUME).then(() => setBubble(null));
        else if (lastCommandSure.current && canReplay(prev, resumeDepth.current, Date.now() - lastCommandAt.current)) {
          resumeDepth.current++;
          try {
            routeAgain(prev, true, sureTurn && lastCommandSure.current);
          } finally {
            resumeDepth.current--;
          }
        }
        else say("There's nothing to pick back up.").then(() => setBubble(null));
        return;
      }
      case "fill": {
        const L = lessonRef.current;
        if (!L) return;
        // (types the answer: only from a sure line. With no name it could be anyone near the mic, W2 round 7)
        if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        const ans = L.answer.replace(/\$([^$]+)\$/g, "$1");
        runTask(
          `On the screen, find the answer blank/box for the homework question about "${L.topic}" and type this answer into it (don't submit): ${ans}`
        );
        return;
      }
      case "yes":
        endAnswer("yes");
        if (pendingTask.current) runTask(`${pendingTask.current}\n(The student said yes, go ahead with what you asked about.)`);
        return;
      case "no":
        endAnswer("no");
        pendingTask.current = null;
        say("No problem, I won't.").then(() => setBubble(null));
        return;
      case "close":
        closeLesson();
        setHeard(null);
        return;
      case "goto":
        if (doLookNoName(intent.mode ?? lessonModeRef.current)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        look(intent.mode ?? lessonModeRef.current, intent.request, null, spoken);
        return;
      case "mode":
        if (doLookNoName(intent.mode)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        setMode(intent.mode);
        look(intent.mode, lastRequest.current, wholeBox.current ?? boxRef.current, spoken);
        return;
      case "look":
        // homework, but they didn't say how to help: one line first ("teach it, or do it and show my work?")
        if (!modeIsClear(text)) return void handleThis(text);
        if (doLookNoName(intent.mode)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        doNamed(intent.mode, text, sureTurn, () => {
          setMode(intent.mode);
          look(intent.mode, intent.request, null, spoken);
        });
        return;
      case "answer":
        gradeAnswer(intent.text, spoken);
        return;
      case "show":
        // (reveals the answer: only from a sure line, typed, clicked or "Milo, ...". "just tell me" said with no name
        // could be anyone near the mic, W2 round 7: he says how to ask, and shows nothing)
        if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        nb?.showAnswer();
        say("Here you go!").then(() => setBubble(null));
        return;
      case "copy":
        // (shows the answer and puts it on the clipboard: only from a sure line, as show and fill. "copy that" said
        // with no name could be anyone near the mic, W2 round 8)
        if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));
        void (nb?.copy() ?? Promise.resolve(false)).then((ok) => say(ok ? "Copied. Paste it wherever you need it." : "I couldn't copy it.")).then(() => setBubble(null));
        return;
      case "practice":
        nb?.practice();
        say("Cooking up three more for you.").then(() => setBubble(null));
        return;
      case "skip":
        skipAhead();
        return;
      case "talk_speed":
        void setTalkSpeed(intent.dir).then((line) => afterSpeedChange(line));
        return;
      case "repeat":
        if (lastSaid.current) say(lastSaid.current).then(() => setBubble(null));
        return;
      case "chat":
        {
          const keep = keepAnswer();
          void chat(intent.text, spoken, { onAnswer: keep?.got }).then(keep?.tell);
        }
        return;
    }
    }
  };

  /** After "slow down" / "talk faster": he says it changed. If a lesson was cut off by it, he does what a "stop"
   *  does: keeps the place and waits for "keep going" (Jake, Dec 10: the simple way; four reviews found the self-resume
   *  restarting him when nobody asked). While a lesson line is playing and nothing was cut, a short note shows
   *  instead, so his answer never talks over the lesson. */
  const afterSpeedChange = async (line: string) => {
    const c = cutRef.current;
    cutRef.current = null;
    const cutLesson = !!c && Date.now() - c.at < 20000 && !!lessonRef.current && !!partCtl.current;
    if (cutLesson) {
      pauseLesson(); // (the place is kept: "keep going" picks it up, now at the new speed)
      interrupted.current = false; // (so an echo of what follows never picks the lesson up by itself)
      // ("keep going" only if there is a place to keep going from)
      await say(resumeRef.current ? `${line} Say keep going when you're ready.` : line, { noBarge: true, aside: true });
      return void setBubble(null);
    }
    if (partCtl.current?.talking()) {
      setBubble(line);
      setTimeout(() => setBubble((b) => (b === line ? null : b)), 4000);
      return;
    }
    await say(line, { noBarge: true, aside: true });
    setBubble(null);
  };
  /** "Stop", Escape and Pause, for what is still on its way: a look, a quiz, a plan, a read of an assignment or a paper. It
   *  may still come back, and then nothing opens and he says nothing. (Dec 29: "Okay, I stopped", and the lesson began.)
   *  What is already up stays: a lesson keeps its place, and a paper he is writing ends by its own stop, with what he has. */
  const stopLoading = () => {
    progress.current.answered(); // (no "Reading problem 4" after it)
    stopRun.current++;
    loadRun.current++;
    studyRun.current++;
    if (busy && lessonRef.current) partRun.current++; // (another explanation of this part)
    if (!lessonRef.current) {
      runId.current++;
      if (!sweep) setBox(null); // (the frame of a problem he had only just found)
    }
    if (writingOn.current) paperRun.current++;
    if (paperRef.current?.phase === "reading") setPaper(null);
    if (assign?.phase !== "writing") {
      hwRun.current++;
      if (assign?.phase === "reading") setWork(null);
    }
    setBusy(false);
    setMood((m) => (m === "looking" || m === "thinking" || m === "writing" ? "idle" : m));
  };
  stopLoadingRef.current = stopLoading;
  theirsAloneRef.current = theirsAlone;
  workRef.current = work;
  /** "Stop": everything he is making, reading, looking up or doing ends. (What is waiting for an answer of theirs, and a lock-in,
   *  are not his work: they stay.) */
  const stopHere = () => {
    stopLoading();
    cutRef.current = null; // (stopped: nothing to pick back up by itself)
    // (a lesson that is talking stops at its line and keeps the place: before, a typed "stop" only cut the
    // line he was on and he went straight on to the next one)
    if (lessonRef.current && partCtl.current && (partCtl.current.talking() || partCtl.current.waiting())) partCtl.current.pause();
    problemQ.current = null;
    makeRun.current++;
    if (fileRuns.current.size) (fileRuns.current.clear(), window.milo.home.echo("files_stop", true));
    fileAsked(null);
    stoppedScreen.current = !!screenJob.current;
    if (screenJob.current) {
      window.clearTimeout(screenJob.current.late);
      window.milo.home.echo("screen_stop", { id: screenJob.current.id });
      screenJob.current = null;
    }
    studyRun.current++;
    void window.milo.studyStop();
    hush();
    void window.milo.paperStop();
    sweepStop.current = true;
    window.milo.stopTask();
    progress.current.answered(); // ("Thinking it over" after "stop" made no sense)
    {
      const had = !!homeResearch.current;
      window.milo.stopResearch();
      if (!workingRef.current && !had && Date.now() < homeQuietUntil.current) window.milo.home.echo("said", stoppedScreen.current ? "Okay, I stopped. Something may still come up on your screen, but I won't save it." : "Okay, I stopped."); // (a computer task and research say it themselves)
    }
    setBubble(null);
  };
  stopHereRef.current = stopHere;
  /** "Stop": he stops talking, stays stopped, and the place in the lesson is kept for "keep going". */
  const pauseLesson = () => {
    cutRef.current = null; // (stopped: "slow down" later never restarts him)
    stopRun.current++;
    resumeRef.current = null; // (a place left by being talked over: the stop sets its own, the line he was on)
    if (partCtl.current) partCtl.current.pause();
    else partRun.current++;
    stopLoading();
    hush();
    setBubble(null);
    setMood("idle");
  };
  pauseLessonRef.current = pauseLesson;
  const lessonState = () => {
    const plan = planRef.current;
    if (!lessonRef.current || !plan) return null;
    // (W2: the printed text, so a number printed in the problem is never taken for another problem; what he worked
    // out, so a value from his own lines is never another problem either; and whether his check question is waiting
    // on the student's answer, with what an answer is read against)
    const awaitingAnswer = awaitingRef.current.on;
    return { plan, cur: Math.min(Math.max(0, partNow.current), plan.parts.length - 1), waiting: !!partCtl.current?.waiting(), canResume: !!resumeRef.current, problemText: lessonText.current, workedText: workedText(), awaitingAnswer, ...(awaitingAnswer ? { answerKey: answerKey() } : {}) };
  };
  /** Another problem named inside the lesson ("what about problem 39?", "what about 2 and 3"), from a sure line: it is
   *  opened as a new homework request (a look at the screen for that problem), never a chat answer about this one.
   *  False = no problem is named. (W2, Dec 12) */
  const openNamedProblem = (text: string, spoken: boolean): boolean => {
    const plan = planRef.current;
    const n = plan ? otherProblem(text, plan, lessonText.current, workedText()) : null;
    if (!n) return false;
    bb("lesson_other_problem", { problem: n });
    const asked = /\b(?:problem|question|number|exercise)\b|#/i.test(text) ? text : `${text.replace(/[\s.?!]+$/, "")} (problem ${n})`;
    look(lessonModeRef.current, asked, null, spoken);
    return true;
  };
  /** The lesson door: ONE decision for a line while a lesson is open (src/main/lessonDecider.ts). rt = the
   *  router's answer, null when it gave none. False = the line is not about the lesson: the usual road. */
  const lessonDecision = useRef<LessonDo | null>(null);
  /** Set (false) only for the decision a no-name lesson line is about to make, in the same tick that it is applied:
   *  that line is never "sure", whatever a "Milo, ..." turn did to turnTrusted while the router was answering.
   *  (Review, Dec 8: the wait for the router was a window in which it could have become sure.) */
  const lessonSure = useRef<boolean | null>(null);
  const saidRecent = useRef<string[]>([]);
  /** He has this problem's printed text and it has parts: one part can be done from the text, with no new
   *  picture of the screen. */
  const canDoFromText = () => lessonText.current.trim().length >= 20 && (planRef.current?.parts.length ?? 0) > 1;
  /** "Do part B for me" inside a lesson: from the text he already read (about 3 s, straight to that part). Dec 8,
   *  Jake's Mac: it took a new look at the whole problem (12 s) and "Milo, do it" first. If the text is not
   *  enough, or the calculator disagrees, the full look runs instead, and only from a sure line. */
  const doPart = async (label: string, spoken: boolean, sure: boolean) => {
    const L = lessonRef.current;
    const plan = planRef.current;
    const whole = wholeBox.current;
    const part = plan ? plan.parts.findIndex((p) => p.label === label) : -1;
    const mineL = lessonKey.current;
    /** The new lines for this one part go INTO the lesson that is up: its other parts, their lines and the
     *  lesson's commands all stay. (Dec 8, Jake's Mac, problem 37: the look for part B came back as a lesson with
     *  ONE part and replaced the five-part lesson; "stop", "next" and questions with no name stopped working.) */
    const into = async (fresh: MiloLesson["steps"], intro?: string) => {
      if (!L || !plan || !whole || part < 0) return;
      const L2: MiloLesson = { ...L, ...(intro ? { intro } : {}), steps: spliceRetry(L.steps, plan, part, fresh) };
      const plan2 = replanAfterRetry(plan, part, fresh.length);
      await lookRef.current(lessonModeRef.current, lastRequest.current, null, spoken, { preset: { ok: true, lesson: L2, box: whole, others: [], plan: plan2, area: false, label: "" }, startPart: part, retry: true, inQueue: !!problemQ.current });
    };
    /** Never silent: whatever went wrong, he says it and how to go on. */
    const cant = (line: string) => {
      setBusy(false);
      setMood("idle");
      return void say(line).then(() => setBubble(null));
    };
    /** The part can't be done from the text he has (it needs a table, a figure or a data file): a new look at the
     *  page, which only a sure line may start. */
    const fromPage = async () => {
      if (!sure) return cant(`${DO_NEEDS_NAME} Or say keep going.`);
      if (!L || !plan || !whole || part < 0 || plan.parts.length < 2) {
        setMode("do");
        return void look("do", label ? `Do part ${label}${plan?.problem ? ` of problem ${plan.problem}` : ""}` : lastRequest.current, whole ?? boxRef.current, spoken);
      }
      const tok = ++partRun.current;
      setBusy(true);
      setMood("thinking");
      void say("I need to look at the page for that one.");
      // (Review, Dec 8, second pass: no time limit here meant "I need to look at the page" and then nothing if the
      // look hung; and "stop" or "next" during it left typing switched off, because busy was cleared after the check.)
      const r = await Promise.race([
        window.milo.look("do", `Do part ${label}${plan.problem ? ` of problem ${plan.problem}` : ""}`, whole).catch(() => ({ ok: false as const, text: "error" })),
        new Promise<{ ok: false; text: string }>((res) => window.setTimeout(() => res({ ok: false, text: "timeout" }), 75_000)),
      ]);
      setBusy(false);
      if (tok !== partRun.current || lessonKey.current !== mineL) return; // a newer request took over: it speaks
      bb("part_do_page", { part: label, ok: r.ok && r.lesson.found && r.lesson.steps.length > 0 });
      if (!r.ok || !r.lesson.found || !r.lesson.steps.length) return cant(`I couldn't work part ${label} out from the page. Say keep going, or ask me another way.`);
      await into(r.lesson.steps, r.lesson.intro);
    };
    // (the lesson is paused, not thrown away: if this can't be done, "keep going" still has its place. Paused
    // BEFORE this run takes its number: pausing takes one too, and a stale number here meant 60 s of silence after
    // "Okay, part B." on Jake's Mac.)
    if (partCtl.current?.talking() || partCtl.current?.waiting()) partCtl.current.pause();
    hush();
    if (!L || !plan || !whole || part < 0 || !canDoFromText()) return fromPage();
    const tok = ++partRun.current;
    setBusy(true);
    setMood("thinking");
    void say(`Okay, part ${label}.`);
    const taught = plan.parts[part].steps.map((i) => L.steps[i]?.say ?? "").join(" ");
    const r = await Promise.race([
      window.milo.partDo({ problem: lessonText.current, topic: L.topic ?? "", part: label, taught }).catch(() => ({ ok: false as const, why: "error" })),
      new Promise<{ ok: false; why: string }>((res) => window.setTimeout(() => res({ ok: false, why: "timeout" }), 20_000)),
    ]);
    setBusy(false);
    bb("part_do", { part: label, ok: r.ok, mine: tok === partRun.current, ...(r.ok ? { steps: r.steps.length } : { why: r.why }) });
    if (tok !== partRun.current || lessonKey.current !== mineL) return; // a newer request took over: it speaks
    if (!r.ok) return fromPage();
    await into(r.steps.map((x) => ({ say: x.say, write: x.write })) as MiloLesson["steps"]);
  };
  /** A line that reached him with no name and is handled inside the lesson only: "keep going" heard on the Mac,
   *  or a line said over him that the Mac judged to be about the lesson (src/main/lessonLine.ts). It can answer,
   *  move, stop, repeat or do a part from text. It can never leave the lesson, start a task, or take a new picture
   *  of the screen. */
  const lessonLineIn = async (text: string, how: "mac" | "barge", heard?: { over: boolean; sinceHim: number; hisVoice?: boolean }) => {
    let st = lessonState();
    if (!st) return;
    const mineL = lessonKey.current;
    // (Review, Dec 8, second pass: "I'm ready for part B" after his "Ready for part B?" was thrown away as his
    // own echo, in silence. His voice can only come back through the mic while he is talking or in the moment
    // after he stops. So: a line said OVER him is always checked (only a plain "stop" is taken as theirs); a reply
    // that began in the first second and a half after he stopped is checked unless it is a lesson control; a
    // later reply is the student's.)
    // (Third pass, Dec 9: "stop" means the whole line is a stop, not a line that starts with "wait" (his own
    // "Wait, why do we divide by n minus one?" came back and was let through); and a line he began to speak
    // during is checked like one said over him.)
    // (L1, Dec 12: the rule is one pure function, lessonLineEcho in ./echo.ts. A reply in the first 1.5 s that is
    // only a piece of one of his recent lines is his echo, whatever his last line was; one that quotes him after a
    // word of its own ("wait", "yes"), or picks one of the two things he offered, is the student's.)
    const over = heard ? heard.over || !!heard.hisVoice : true;
    // His own words coming back through the mic are not the student's (this road has no other echo check). He
    // was not really interrupted: he finishes his line and goes on, and the bar to interrupt him goes above how
    // loud his own voice just proved to be.
    if (how === "barge" && lessonLineEcho(text, saidRecent.current, heard, st)) {
      bb("ignored_own_echo", { how: "lesson_line", chars: text.length, over });
      ears.current?.echoed(); // (same tick: that line gives back the no-name reply it used; L1-b)
      if (heard ? heard.over : true) ears.current?.selfInterrupted(); // (only a line said over him says anything about how loud his voice is here)
      if (!interrupted.current) return;
      interrupted.current = false;
      const cut = lastSaid.current;
      if (cut) await say(cut, { noBarge: true });
      const r = resumeRef.current;
      resumeRef.current = null;
      if (r) r();
      else setBubble(null);
      return;
    }
    window.milo.quietLog(60_000);
    // ("ok, ready for part c" while he waits on "Ready for part C?": a yes said back with his words. Only his ready
    // line: after "What's the next step?" an "okay, what's the next step" is no yes. L1, Dec 12.)
    let d = decideOnMac(how === "barge" && affirmsHisQuestion(text, saidRecent.current, st) ? "yes" : text, st);
    let rt: MiloRoute | null = null;
    // his check question is waiting: a short reply that is an answer is graded on this Mac, with no router call (W2).
    // A request for the answer ("just tell me", "just tell me the answer") is decided here too: with no name it can
    // only be "say Milo, do it" (or do it, from typed text), whatever the router said (W2 round 6: no new router call)
    if (!d && st.awaitingAnswer) {
      const a = decideLesson(text, st, null, { trusted: false, fromText: canDoFromText() });
      if (a.do === "answer" || (isDoIt(text) && (a.do === "say" || a.do === "do_it"))) d = a;
    }
    if (!d) {
      setMood("thinking");
      const got = await window.milo.route(text, routeCtxRef.current()).catch(() => null);
      st = lessonState();
      if (!st || lessonKey.current !== mineL) return; // the lesson closed or changed meanwhile
      rt = got && !(got as MiloRoute).failed ? (got as MiloRoute) : null;
      d = decideLesson(text, st, rt, { trusted: false, fromText: canDoFromText() });
    }
    bb("lesson_line", { how, do: d.do, chars: text.length }); // (never the words)
    if (d.do === "none") return; // (thinking talk while he waits on the answer: nothing at all, not even a mood)
    if (d.do === "leave") {
      // not about this lesson after all: nothing happens with it. If he was talked over (he stopped), he says how
      // to reach him; if he was only waiting, he keeps waiting.
      setMood("idle");
      if (!interrupted.current) return;
      return void say(BARGE_HINT, { noBarge: true, aside: true }).then(() => setBubble(null));
    }
    lessonDecision.current = d;
    lessonSure.current = false; // (read and cleared by the lesson case below, in this same tick)
    applyRoute({ kind: "lesson", ...(rt?.lesson_action ? { lesson_action: rt.lesson_action } : {}), ...(rt?.part ? { part: rt.part } : {}) }, text, true, { kind: "chat", text } as unknown as Intent, false);
  };
  const lessonLineRef = useRef(lessonLineIn);
  lessonLineRef.current = lessonLineIn;
  const lessonDoor = (text: string, spoken: boolean, rt: MiloRoute | null, local: Intent, sure: boolean): boolean => {
    const st = lessonState();
    if (!st) return false;
    // sure = surely the student (typed, clicked, "Milo" heard on this Mac, push-to-talk), read ONCE by routeNow before
    // it asked the router: a "Milo, ..." turn while the router answered never makes this line sure (W2 round 8)
    const d = decideLesson(text, st, rt, { trusted: sure, fromText: canDoFromText() });
    // another problem named ("what about problem 39?"): opened as a new homework request, only from a sure line (W2)
    if (d.do === "leave" && sure && openNamedProblem(text, spoken)) return true;
    if (d.do === "leave") return false;
    lessonDecision.current = d;
    applyRoute({ kind: "lesson", ...(rt?.lesson_action ? { lesson_action: rt.lesson_action } : {}), ...(rt?.part ? { part: rt.part } : {}) }, text, spoken, local, sure);
    return true;
  };
  const applyRoute = (rt: MiloRoute, text: string, spoken: boolean, local: Intent, sureLine: boolean) => {
    switch (rt.kind) {
      case "lecture":
        if (rt.on === false) return void (recRef.current ? stopLecture() : say("I'm not listening to a class right now.").then(() => setBubble(null)));
        // (it turns the mic on: only from a line that is surely the student's)
        if (!sureLine) return void say("Say “Milo, listen to my lecture” and I'll start.").then(() => setBubble(null));
        return void startLecture(text);
      case "aevos": {
        const go = goFrom(rt);
        if (!go) return void notMine(); // (something to change there: theirs to click)
        return void goAevos(joined(go, spoken && aevosLast.current && Date.now() - aevosLast.current.at < 20e3 ? aevosLast.current.go : null), text, spoken, sureLine, rt.after);
      }
      case "edit_paper":
        if (discussion && followsUpDraft(text)) return void startDiscussion(text); // the open draft, not a doc
        if (changeHere(text, spoken)) return; // (the one in the chat, not a page in Chrome)
        return void startEdit(text);
      case "cite":
        if (findingOf(text)) return void work(text, spoken); // sources on a topic, not for a paper of theirs
        return void (/\b(this|that) (page|article|site|website)\b|^cite this\b/i.test(text) ? startCitePage(text) : startEdit(text));
      case "discussion":
        return void startDiscussion(text);
      case "make": {
        const a = fileAsk(text), what = (["slides", "sheet", "code"].includes(rt.app ?? "") ? rt.app : "doc") as FileAsk["what"];
        return void makeFile(a ?? { what, kind: (rt.request ?? "").slice(0, 40), text, google: false, as: "", bare: false, open: false, from: false }, spoken, text);
      }
      case "classes":
        return void askClasses(text, spoken);
      case "reading":
        return void startReading(text);
      case "undo":
        return void runUndo();
      case "lesson": {
        // The lesson decider (claude/milo-master-brain-spec.md): the AI read the words knowing the lesson that is
        // open, and src/main/lessonDecider.ts held its pick to the rules (a question is never a move, nothing said
        // about the lesson leaves it, do mode only from a sure line). ONE action comes out; this does it. The
        // lesson is never left or replaced from here.
        const st = lessonState();
        if (!st) return void chat(text, spoken);
        const sure = lessonSure.current ?? sureLine; // (a no-name lesson line: never sure; sureLine was read before the router was asked)
        lessonSure.current = null;
        const d = lessonDecision.current ?? decideLesson(text, st, rt, { trusted: sure, fromText: canDoFromText() });
        lessonDecision.current = null;
        if (d.do === "none") return; // (thinking talk while he waits on the answer: nothing at all, W2 round 4)
        const plan = st.plan;
        const ctl = partCtl.current;
        const cur = plan.parts[st.cur] ?? null;
        // act: the action in the menu's words ("next" / "back" / "repeat" / "part" are moves; the router's
        // "restart" comes out of the decider as a move to the first part)
        const act = d.do === "nav" ? d.nav.kind : d.do;
        bb("lesson_decide", { act, router: rt.lesson_action ?? "", restart: rt.lesson_action === "restart", part: rt.part ?? "", on: cur?.label ?? "", open: !!ctl });
        if (act === "leave") return void ((sure && openNamedProblem(text, spoken)) || chat(text, spoken));
        if (d.do === "answer") return void gradeAnswer(d.text, spoken); // (his check question, answered: graded)
        if (act === "stop") return void pauseLesson();
        if (act === "resume") {
          const r = resumeRef.current;
          resumeRef.current = null;
          return void (r ? r() : say(NOTHING_TO_RESUME).then(() => setBubble(null)));
        }
        if (act === "explain_again") return void reexplain(spoken);
        if (d.do === "nav" && (act === "next" || act === "back" || act === "repeat" || act === "part")) {
          if (ctl) return void ctl.nav(d.nav);
          return void say(MISSED).then(() => setBubble(null)); // (the lesson is still being set up: never a guess)
        }
        if (d.do === "say") {
          // one line from him and the lesson stays as it is ("I only see parts A to C here.", how to ask for do mode)
          if (ctl?.talking()) ctl.pause();
          hush();
          return void say(d.say).then(() => setBubble(null));
        }
        if (d.do === "do_it" && act === "do_it") {
          // "do part b for me": he does it (the lines he taught stay kept for the other parts)
          const label = d.part || (cur?.label ?? "");
          return void doPart(label, spoken, sure);
        }
        // a question about it: answered about the part he is on, and the lesson stays open
        const about = `${plan.problem ? `problem ${plan.problem}` : "the problem on screen"}${cur?.label ? `, part ${cur.label}` : ""}`;
        const waited = ctl?.waitingPart() ?? null; // (he had asked "Ready for part B?")
        if (ctl?.talking()) {
          // asked while he was talking (typed, or said in a gap): he stops at that line and the place is kept
          ctl.pause();
          hush();
        }
        const cut = resumeRef.current; // (he was in the middle of a line when they asked)
        const mineL = lessonKey.current;
        return void chat(`${text}\n(Asked during a homework lesson on ${about}: "${lessonRef.current?.topic ?? ""}". You just said: "${lastSaid.current.slice(0, 240)}". Answer exactly this, about that step, with the problem's own numbers, in two or three short sentences. No greeting, no new topic. Their words came through speech recognition: if they make no sense for this step (for example "I'd be denied" for "why do we divide"), they were misheard. Then work out the question about this step that sounds most like them, say "I think you asked" and that question in a few words, and answer that.)`, spoken, { inLesson: true }).then(async () => {
          // ...and then back to the lesson, never just silence and never a restart: "Say keep going when you're
          // ready." when he was cut off mid-line, or "Ready for part B?" again when he was waiting on that.
          if (lessonKey.current !== mineL || !lessonRef.current || interrupted.current) return;
          const tail = afterQuestion({ canResume: !!cut && resumeRef.current === cut, waiting: waited !== null && partCtl.current === ctl && ctl?.waitingPart() === waited, nextLabel: waited !== null ? plan.parts[waited]?.label ?? "" : "" });
          if (!tail) return;
          await say(tail);
          setBubble(null);
          if (spoken || ears.current?.mode === "always") listen();
        });
      }
      case "ask": {
        // Not sure what they meant: ask with buttons instead of guessing. Tapping (or saying) one runs it.
        const options = rt.choices ?? [];
        setChatOpen(false); // the buttons sit where the chat box is: show them on their own
        setMood("idle");
        setBubble(null);
        setOffer({ seen: rt.question ?? "", options });
        bb("route_ask", { text, options: options.map((o) => o.label) });
        say(`${rt.question ?? "What do you want me to do?"} ${options.map((o) => o.label).join(", or ")}?`).then(() => setBubble(null));
        return;
      }
      case "research":
        {
          const find = findingOf(text);
          startResearch(find?.question ?? (rt.question?.trim() || text), spoken, !!researchQ && rt.followUp === true, find ?? undefined);
        }
        return;
      case "task":
        if (aboutAevos(text, newBaseRef.current && homeFront.current)) return void (newBaseRef.current ? notMine() : (window.milo.home.open(), say("Opening Aevos.").then(() => setBubble(null)))); // (his own window: never clicked by the computer agent)
        if (local.kind === "chain") runChain(local.steps, spoken, sureLine);
        else void work(text, spoken);
        return;
      case "look": {
        const m = rt.mode ?? (lessonRef.current ? lessonModeRef.current : "teach"); // (the mode the do-mode nudge checked: W2 round 10)
        // a whole section of what's open ("go through lab one ... teach me everything"): the section teacher
        const sec = m !== "do" ? sectionAsk(text) : null;
        if (sec) return void studyGo({ name: sec }, text);
        if (!modeIsClear(text) && !lessonRef.current && !problemQ.current) return void handleThis(text);
        doNamed(m, text, sureLine, () => {
          setMode(m);
          look(m, text, null, spoken);
        });
        return;
      }
      case "move":
        moveMilo(rt.where ?? "away");
        if (rt.after) setTimeout(() => routeAgain(rt.after!, spoken, sureLine), 900);
        return;
      case "screen_question":
        askAboutScreen(text, spoken);
        return;
      case "kit": {
        const app = (["study", "sketch", "notes", "sheet", "planner", "pocket"].includes(rt.app ?? "") ? rt.app : "study") as KitApp;
        // Already open: do it in place (no reload). Otherwise open it with the request.
        if (kitApp === app && rt.request && kitRef.current?.direct(rt.request)) {
          /* handled in the open app */
        } else openKitVia(app, rt.request?.trim() || text, { via: "route", sure: sureLine, spoken });
        if (rt.after) setTimeout(() => routeAgain(rt.after!, spoken, sureLine), 1200);
        return;
      }
      case "in_app": {
        const req = rt.request?.trim() || text;
        if (kitApp && kitRef.current?.direct(req)) {
          /* the open app handles it */
        } else if (!kitApp && changeHere(text, spoken)) {
          /* the document or slides in the chat */
        } else if (!kitApp && changeMade(req, spoken)) {
          /* the drawing, table or plan he just made in the chat */
        } else if (kitApp || rt.app) openKitVia(((rt.app as KitApp) || kitApp) as KitApp, req, { via: "route", sure: sureLine, spoken });
        else chat(text, spoken);
        if (rt.after) setTimeout(() => routeAgain(rt.after!, spoken, sureLine), 1200);
        return;
      }
      case "kit_menu":
        if (newBaseRef.current) return void canDo(); // (Aevos is more than his six small apps)
        setRingOpen(true);
        say("Here's what I can open.").then(() => setBubble(null));
        return;
      case "hold":
        kitRef.current?.hold();
        return;
      case "drop":
        kitRef.current?.drop(rt.target);
        return;
      case "close":
        if (kitApp) kitRef.current?.close();
        else if (tool) closeTool();
        else if (researchQ) closeResearch();
        else if (quiz) closeQuiz();
        else if (lessonRef.current) closeLesson();
        else setMood("idle");
        setHeard(null);
        if (rt.after) setTimeout(() => routeAgain(rt.after!, spoken, sureLine), 400);
        return;
      case "open_result":
        if (researchTop.current) {
          window.milo.openUrl(researchTop.current);
          say("Opened it in Chrome.").then(() => setBubble(null));
        } else runTask(text, spoken);
        return;
      case "sweep":
        if (areaAll(text)) return;
        // (the router said sweep: only from a sure line, as in runIntent. W2 round 9)
        if (!sureLine) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));
        runSweep(SHOW_ONLY.test(text.toLowerCase()) ? false : FILL_IN.test(text.toLowerCase()) ? true : undefined);
        return;
      case "build":
        startBuild(text);
        return;
      case "quiz":
        startQuiz(text);
        return;
      case "brief":
        // "what's due…" is a radar question: answered instantly from D2L's data, not the slow page read
        if (/\b(due|deadline|homework|assignment|coming up)\b/i.test(text)) askRadar(askedDays(text) ?? 14);
        else startBrief(spoken);
        return;
      case "watch":
        setWatch(rt.on ?? true);
        return;
      case "checkwork":
        checkWorkNow();
        return;
      case "lockin": {
        setChatOpen(false);
        if (rt.on === false) {
          if (lockOn) lockRef.current?.stop("voice");
          else say("We're not locked in right now.").then(() => setBubble(null));
          return;
        }
        if (lockOn) {
          say("We're already locked in.").then(() => setBubble(null));
          return;
        }
        const p = parseLockIn(text);
        const minutes = rt.minutes && rt.minutes > 0 ? Math.round(rt.minutes) : p.minutes ?? 25;
        lockRef.current?.start(Math.max(5, Math.min(240, minutes)), rt.request?.trim() || p.topic);
        return;
      }
      default:
        {
        const keep = keepAnswer();
        void chat(text, spoken, { onAnswer: keep?.got }).then(keep?.tell);
      }
    }
  };

  /** "What can you do?", asked any other way, in Aevos. */
  const canDo = () => {
    if (Date.now() >= homeQuietUntil.current) guideOpen.current = { place: "tools", at: Date.now() }; // (typed in Aevos: it takes the yes itself)
    void say(`${CAN_DO} Want me to open All tools?`).then(() => setBubble(null));
  };
  // ---- moving around in Aevos (aevosGo.ts) ----
  /** A line of his about getting around. Said out loud, it belongs to no chat: Aevos shows it and keeps it out of them. */
  const aevosSay = (line: string, typedAtHome = Date.now() < homeQuietUntil.current) => {
    if (!typedAtHome) window.milo.home.echo("go_line", line);
    return say(line);
  };
  /** Go to a place in Aevos: open its window, tell it where, and say one short line once it is there. Two classes that
   *  fit, or none: he asks, and goes nowhere. */
  const goAevos = async (go: AevosGo, text: string, spoken: boolean, sure: boolean, after?: string, picked?: AevosTo, before?: { words: string[]; asks: string[] }) => {
    progress.current.answered(); // (something shows right away: no progress line)
    setMood("idle");
    const run = ++aevosRun.current;
    aevosLast.current = { go, at: Date.now() };
    const words = [...(before?.words ?? []), text], asks = before?.asks ?? [];
    aevosClasses.current = await window.milo.kit.classes().then((s) => s.classes, () => aevosClasses.current); // (a class added a minute ago counts)
    if (run !== aevosRun.current) return; // (the rest of the sentence came in meanwhile: that one goes)
    const base = newBaseRef.current;
    const r = !base ? { ok: true as const, to: { place: "home" as const }, say: "Opening Aevos." } : picked ? { ok: true as const, to: picked, say: "Here's that chat." } : resolveGo(go, { classes: aevosClasses.current, chats: savedChats() });
    if (!r.ok) {
      bb("aevos_ask", { place: go.place, options: r.options.length });
      const told = { words, asks: [...asks, r.ask] };
      const options = r.options.map((o) => ({ label: o.label, say: "", run: () => ((aevosAsk.current = null), (chipsRef.current = null), void goAevos(o.go, text, spoken, sure, after, o.to, told)) }));
      aevosAsk.current = { go, at: Date.now(), ...told, one: options.length === 1 ? options[0].run : null };
      if (options.length) (chipsRef.current = { seen: r.ask, options }), setOffer({ seen: r.ask, options });
      return void aevosSay(r.ask).then(() => setBubble(null));
    }
    const key = JSON.stringify(r.to);
    const again = aevosWent.current.key === key && Date.now() - aevosWent.current.at < 15e3; // (speech comes in pieces: the same place twice is one trip, said once)
    window.clearTimeout(aevosTrip.current?.late);
    const trip = {
      id: Date.now() + run, // (never the same twice)
      base,
      to: r.to,
      words,
      asks,
      more: !!after,
      line: r.say,
      done: () => {
        aevosWent.current = { key, at: Date.now() };
        sw.mark("done");
        window.milo.convo.note({ type: "did", what: `Opened ${r.to.place.replace("_", " ")} in Aevos` });
        const then = () => after && routeAgain(after, spoken, sure);
        if (again) return void then();
        void say(r.say).then(() => (setBubble(null), then()));
      },
      late: window.setTimeout(() => {
        if (aevosTrip.current !== trip) return;
        aevosTrip.current = null;
        bb("aevos_late", { place: r.to.place });
        void aevosSay("Aevos didn't open. Ask me once more.").then(() => setBubble(null));
      }, 12e3),
    };
    aevosTrip.current = trip;
    bb("aevos_go", { place: r.to.place, class: !!r.to.classId, again });
    void window.milo.home.open().then(tellAevos, () => {});
  };
  /** Home takes this when it is drawn and listening. A window still loading says "ready" and is told again. */
  const tellAevos = () => {
    const t = aevosTrip.current;
    if (t) window.milo.home.echo("go", { id: t.id, base: t.base, to: t.to, words: t.words, asks: t.asks, more: t.more, line: t.line });
  };
  const tellAevosRef = useRef(tellAevos);
  tellAevosRef.current = tellAevos;
  const notMine = () => {
    progress.current.answered();
    setMood("idle");
    void aevosSay(NOT_MINE).then(() => setBubble(null));
  };

  /** Mark this moment in the black-box log, so the bug is easy to find. */
  const flagNow = (note = "") => {
    window.milo.flag(note).then(() => {
      sfx.lock();
      setBubble("Flagged. I saved what just happened.");
      setTimeout(() => setBubble((b) => (b === "Flagged. I saved what just happened." ? null : b)), 2500);
    });
  };
  const runUndo = () => {
    setMood("thinking");
    window.milo.activity
      .undoLast()
      .then((r) => {
        setMood(r.ok ? "happy" : "idle");
        return say(r.ok ? `Done. ${r.text}` : r.text);
      })
      .then(() => setBubble(null));
  };
  const flagRef = useRef(flagNow);
  flagRef.current = flagNow;
  useEffect(() => window.milo.onFlag(() => flagRef.current("shortcut")), []);
  useEffect(() => window.milo.activity.onOpen(() => setActivityOpen(true)), []);
  // Typed in Home base: same router, same Milo, answered quietly there.
  useEffect(
    () =>
      window.milo.home.onRouteText((text) => {
        homeQuietUntil.current = Date.now() + 120e3;
        fromHome.current = true;
        routeRef.current(text, false);
      }),
    []
  );
  // Home base knows when he is out on the student's homework, and how far he is
  const sweepOn = !!sweep && ["scanning", "working", "scrolling"].includes(sweep.status);
  const sweepAll = sweep?.results.length ?? 0;
  const sweepHas = Math.max(0, sweepAll - (sweep?.left ?? 0));
  const sweepTold = useRef(false);
  useEffect(() => {
    if (!sweepOn && !sweepTold.current) return;
    sweepTold.current = sweepOn;
    window.milo.home.echo("sweep", { on: sweepOn, done: sweepHas, of: sweepAll });
  }, [sweepOn, sweepHas, sweepAll]);
  // One Milo (src/renderer/oneMilo.ts): he is in Home base or on this screen, never both. His body only.
  // typed at home and still working on it: he stays quiet until it's done (speaking to him ends it, as before)
  useEffect(() => {
    if (!working && !busy) return;
    const t = window.setInterval(() => Date.now() < homeQuietUntil.current && (homeQuietUntil.current = Math.max(homeQuietUntil.current, Date.now() + 60e3)), 15e3);
    return () => window.clearInterval(t);
  }, [working, busy]);
  const atIt = busy || working || sweepOn || !!pending;
  useEffect(() => window.milo.home.echo("at_it", { on: atIt }), [atIt]); // (work from their phone waits for this, and is over when it is)
  /** What their iPhone sent, while it is going: shown here too, since Home can be behind the page he works on. */
  const [phoneSaid, setPhoneSaid] = useState<PhoneSaid | null>(null);
  useEffect(() => {
    void window.milo.phone({ do: "said" }).then((r) => setPhoneSaid(r.said), () => {});
    return window.milo.onPhone((a) => a.do === "now" && setPhoneSaid(a.said));
  }, []);
  const { on: newBase, known: lookKnown } = useBaseSaid();
  newBaseRef.current = !!newBase;
  const [homeSays, setHome] = useState<HomeWhere>(NOT_HOME);
  const homeNow = newBase ? homeSays : NOT_HOME;
  const homeIsOpen = useRef(false);
  homeIsOpen.current = homeSays.open;
  homeFront.current = homeNow.front;
  useEffect(() => {
    void window.milo.kit.classes().then((s) => void (aevosClasses.current = s.classes), () => {});
  }, [newBase, homeSays.open]);
  homeOpen.current = homeNow.open;
  useEffect(() => ears.current?.setDeaf(homeNow.rec), [homeNow.rec]); // (off with the new Home base: never stuck)
  const needed = screenNeeds(
    {
      work: (setup && !newBase) || !!lesson || sweepOn || working || !!offer || !!nudge || !!preflight || menu || chatOpen || !!picking || watching,
      talk: !!bubble || speaking || !!pending || busy || earState === "hearing" || earState === "thinking" || !!answering,
    },
    homeNow
  );
  const [out, setOut] = useState(false);
  useEffect(() => {
    if (needed) return setOut(true);
    const t = window.setTimeout(() => setOut(false), 900); // (between two of his lines he doesn't run home and back)
    return () => window.clearTimeout(t);
  }, [needed]);
  useEffect(() => {
    if (newBase && homeSays.out !== out) window.milo.home.echo("where", { out });
  }, [newBase, out, homeSays]);
  useEffect(() => {
    if (newBase) window.milo.home.echo("where", { out: false }); // this screen just started: home answers with where he is
  }, [newBase]);
  const drawn = drawnOnScreen(homeNow);
  useEffect(() => {
    if (newBase) window.milo.frogRect(spotFor(homeNow, { x: pos.x, y: pos.y, width: MILO_W, height: MILO_H }), watchAt); // (after the two effects above that send his place)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newBase, drawn, pos.x, pos.y, watchAt]);
  useEffect(() => {
    if (!drawn) hover(false); // he left from under the mouse: the screen must not keep catching it
  }, [drawn, hover]);
  // Home base's Next up card: Start together / Do it for me
  useEffect(
    () =>
      window.milo.home.onAction((a) => {
        if ((a as { kind: string }).kind === "mic_off") return void ((micStopped.current = true), micLiveNow() && (closeTalk("home") ? (pendingRef.current && cancelPending(), setBubble(null)) : void micOff("home")));
        if ((a as { kind: string }).kind === "school") {
          // the first five minutes, in Aevos: the school's own sign-in page, here on the right. Home watches for "you're in"
          const s = a as unknown as { on: boolean; url?: string };
          return void setSchoolPage(s.on && /^https:\/\//.test(String(s.url)) ? String(s.url) : "");
        }
        if ((a as { kind: string }).kind === "come_out") return void ((a as unknown as { on: boolean }).on ? lessonRef.current || (setOffer(null), setChatOpen(false), setMenu(true)) : (setMenu(false), hover(false))); // (as with ⌘⇧M)
        if ((a as { kind: string }).kind === "ready") return void tellAevosRef.current(); // (Aevos is drawn and listening)
        if ((a as { kind: string }).kind === "went") {
          const t = aevosTrip.current;
          if (!t || t.id !== (a as unknown as { id: number }).id) return;
          aevosTrip.current = null;
          window.clearTimeout(t.late);
          return void t.done();
        }
        if ((a as { kind: string }).kind === "screen_done") return void screenDoneRef.current(a as unknown as { id: number; ok: boolean; say: string });
        if ((a as { kind: string }).kind === "open_item") return void openItemRef.current(String((a as unknown as { id: string }).id));
        if ((a as { kind: string }).kind === "snap_for") {
          const k = a as unknown as { id: string; name: string };
          return void (snapFor.current = { id: String(k.id), name: String(k.name).slice(0, 120), at: Date.now() });
        }
        const where = readWhere(a);
        if (where) {
          const now = readAt((a as unknown as { at?: unknown }).at);
          if (now?.screen?.id !== homeAt.current?.screen?.id) screenSince.current = Date.now();
          homeAt.current = now;
        }
        if (where) return setHome(where); // first: anything unknown below is read as "do it for me"
        if ((a as { kind: string }).kind === "stop") return void ((homeQuietUntil.current = Date.now() + 120e3), (typedAsk.current = true), stopRun.current++, stopHereRef.current()); // (his Stop button there: never the word "stop", which a lock-in or a waiting email would take)
        homeQuietUntil.current = Date.now() + 120e3;
        unasked.current = false;
        typedAsk.current = true; // clicked
        if (a.kind === "together") void startHomeworkRef.current(`${a.item.title} ${a.item.course}`.trim(), false, { target: "", here: false }, a.item);
        else if (a.kind === "teach") void teachFirstRef.current(a.item);
        else if (a.kind === "study_today")
          // Today's 10: the Study app opens as at every door (toolHost's own way), then today's questions for that class
          runTool({ study: (x, ctx) => (toolHost.current.study?.({ app: "study" }, ctx), kitRef.current?.today(a.classId, a.size)) }, "study", { step: "review_today", classId: a.classId, size: a.size }, { via: "home", sure: true, spoken: false }, (n, d) => bb(n, d));
        else if (a.kind === "study_lesson")
          // his lesson, at its place: as above
          runTool({ study: (x, ctx) => (toolHost.current.study?.({ app: "study" }, ctx), kitRef.current?.lesson({ id: a.id, over: a.over, classId: a.classId, topic: a.topic })) }, "study", { step: "teach_lesson" }, { via: "home", sure: true, spoken: false }, (n, d) => bb(n, d));
        else void doItForMeRef.current(a.item);
      }),
    []
  );
  useEffect(() => window.milo.onOpenFeedback(() => setFeedback("")), []);

  /** "Milo, when's my next exam?" with D2L open: read the screen and answer out loud. */
  const askAboutScreen = async (question: string, spoken: boolean) => {
    setMood("looking");
    setBubble("Reading your screen…");
    const r = await window.milo.screenAsk(question);
    if (!r.ok && (r as { asked?: boolean }).asked) return void setMood("idle");
    if (!r.ok && r.text === IS_IT_REAL) return theirsAlone(r.text, () => void askAboutScreen(question, spoken));
    const asked = Date.now();
    setMessages((m) => [...m, { role: "user", content: question, at: asked }, { role: "assistant", content: r.text, at: Date.now(), feature: "screen_question" }]);
    setMood(r.ok ? "happy" : "thinking");
    await say(r.text);
    setBubble(null);
    if (spoken) listen();
  };

  /** Open one of Milo's own apps (Study, Sketch, Notes, Sheet, Planner, Pocket). */
  const openKit = (app: KitApp, request = "") => {
    progress.current.answered(); // (something shows right away: no progress line)
    // a follow-up about the section just taught ("sketch it from memory", "quiz me on this lab"): the app gets
    // the section itself (kept apart from the request), so it never says "I don't have your handout"
    const th = studyNow();
    const said = lastAsk.current || request; // judged on the student's own words, not the router's rewording
    const context = th && th.notes && (app === "study" || app === "sketch") && aboutSection(said, th) ? `From the student's study guide, the section "${th.section}":\n${th.notes}` : undefined;
    if (context) bb("kit_with_section", { app, section: th?.section });
    setRingOpen(false);
    setChatOpen(false);
    setLesson(null);
    setBox(null);
    if (researchQ) closeResearch();
    if (tool) closeTool();
    setRpSize(app === "pocket" || app === "notes" ? "compact" : "half");
    setMood("writing");
    kitRef.current?.open(app, request, context);
  };
  toolHost.current = { study: (a) => openKit("study", typeof a.request === "string" ? a.request : "") };
  /** A door into Milo's apps. Study goes through the one shared call (runTool); the other apps open as before. */
  const openKitVia = (app: KitApp, request: string, ctx: RunCtx) => {
    if (madeHere(app, request, ctx.spoken)) return; // (made right there in Aevos)
    if (newBaseRef.current && Date.now() < homeQuietUntil.current) window.milo.home.echo("said", `It's open on your screen, in ${app === "sheet" ? "Sheet" : app === "pocket" ? "my pocket" : app[0].toUpperCase() + app.slice(1)}.`); // (typed at home: the chat says where it went)
    if (app === "study") runTool(toolHost.current, "study", { app: "study", request }, ctx, (n, d) => bb(n, d));
    else openKit(app, request);
  };
  // ---------- where things land (landing.ts) ----------
  const nameOf = (id: string | null) => aevosClasses.current.find((c) => c.id === id)?.name ?? "";
  /** The class something is made for: one the words name, else the one they are in. undefined: neither says. */
  /** The class they named for keeping it ("my bio notes"): a short name counts, two that fit don't. */
  const classSaid = (t: string): string | undefined => {
    if (!t) return undefined;
    const l = classesFor(t, aevosClasses.current);
    return l.length === 1 ? l[0].id : classIn(t, aevosClasses.current) ?? undefined;
  };
  const classHere = (text: string): string | undefined => classIn(text, aevosClasses.current) ?? homeAt.current?.classId ?? undefined;
  const done = (line: string, spoken: boolean) => {
    setMood("happy");
    if (!spoken && Date.now() < homeQuietUntil.current) (window.milo.home.echo("said", line), progress.current.answered(), window.setTimeout(() => setMood("idle"), 1500));
    else void aevosSay(line).then(() => setBubble(null));
  };
  /** Their own open screen does it: its own Milo draws, teaches or makes it there. It tells when it is really up. */
  const screenDo = (ask: ScreenAsk, keep: boolean, spoken: boolean) => {
    progress.current.answered();
    setMood("writing");
    window.clearTimeout(screenJob.current?.late);
    const id = Date.now();
    bb("screen_do", { how: ask.how, keep });
    screenJob.current = {
      id,
      spoken,
      late: window.setTimeout(() => {
        if (screenJob.current?.id !== id) return;
        screenJob.current = null;
        done("That didn't come up on your screen. Ask me once more.", spoken);
      }, 150e3),
    };
    window.milo.home.echo("screen_do", { id, how: ask.how, text: ask.text, keep });
  };
  const screenDoneRef = useRef<(d: { id: number; ok: boolean; say: string }) => void>(() => {});
  screenDoneRef.current = (d) => {
    const j = screenJob.current;
    if (!j || j.id !== d.id) return; // (one the student clicked themselves: the screen says it)
    window.clearTimeout(j.late);
    screenJob.current = null;
    if (d.ok) screenSince.current = Date.now(); // (what is on the screen is the newest thing now)
    bb("screen_done", { ok: d.ok });
    done(d.say, j.spoken);
  };
  /** Something from the Library, in the small app it was made with: to change it, or to practice. */
  const openItemRef = useRef<(id: string) => void>(() => {});
  openItemRef.current = (id) => {
    setChatOpen(false);
    setRingOpen(false);
    setRpSize("half");
    kitRef.current?.openSaved(id);
  };
  const inWords: Record<string, string> = { sketch: "Drawing it", sheet: "Building the table", planner: "Making your plan", note: "Writing it" };
  const guideAsked = useRef<{ request: string; classId: string; keep: Landing | null; at: number } | null>(null);
  /** Drawings, tables, plans, notes and study guides asked for in Aevos are made right there: they show in the chat, are filed
   *  in the class, and say so only when it is true. (They used to open another window over it.) */
  const makeAtHome = async (app: "sketch" | "sheet" | "planner" | "note", request: string, o: { spoken: boolean; land?: Landing | null; /** picked by the student: null is "no class" */ classId?: string | null; /** the one it changes */ over?: Made }) => {
    const mine = ++makeRun.current, land = o.land ?? null, guide = app === "note" && wantsClassGuide(request);
    const left = () => mine !== makeRun.current;
    progress.current.answered();
    setChatOpen(false);
    setMood("writing");
    lastFeature.current = "kit";
    const step = (t: string) => window.milo.home.echo("step", t);
    window.milo.home.echo("making", { run: mine }); // (Home keeps which chat asked)
    const fail = (line: string) => (endedAtHome("Couldn't finish"), setMood("idle"), void say(line).then(() => setBubble(null)));
    const named = o.classId !== undefined ? o.classId : o.over ? o.over.classId : classSaid(land?.keepIn ?? "") ?? classHere(request);
    const task = await window.milo.kit.taskClass({ request, app: app === "note" ? "notes" : app, portal: portal || "", soft: !guide, ...(named !== undefined ? { classId: named } : {}) }).catch(() => null);
    if (left()) return;
    if (task?.ask) {
      const options = [...task.ask.options.slice(0, 2).map((c) => ({ label: c.label.slice(0, 32), id: c.id as string | null })), { label: "No class", id: null }].map((c) => ({ label: c.label, say: "", run: () => ((chipsRef.current = null), void makeAtHome(app, request, { ...o, classId: c.id })) }));
      chipsRef.current = { seen: task.ask.question, options };
      setOffer({ seen: task.ask.question, options });
      setMood("idle");
      return void say(`${task.ask.question} ${options.map((x) => x.label).join(", or ")}?`).then(() => setBubble(null));
    }
    const classId = task?.classId ?? null, cls = nameOf(classId);
    step(inWords[app]);
    let made: Made | null = null, line = "", data: unknown = null;
    if (guide && classId) {
      const off = window.milo.kit.onGuideProgress((t) => !left() && step(t.replace(/…$/, "")));
      const g = await window.milo.kit.guide(request, portal || "").catch(() => ({ ok: false as const, text: "Something went wrong. Try again." }));
      off();
      if (left()) return;
      if (!g.ok) return fail(g.text);
      if (g.kind === "ask") {
        guideAsked.current = { request, classId, keep: land, at: Date.now() };
        endedAtHome("I need one thing from you");
        setMood("idle");
        return void say(`${g.say} Or say “everything so far”.`).then(() => setBubble(null));
      }
      made = { id: g.noteId, app: "note", title: g.title, classId };
      line = g.say;
    } else if (app === "note") {
      const n = await window.milo.kit.makeNote(request).catch(() => null);
      if (left()) return;
      if (!n?.ok) return fail(n && !n.ok ? n.text : "I couldn't write that. Try again.");
      const kept = await window.milo.kit.saveNote({ ...n.data, course: cls || n.data.course || "General" }).catch(() => null);
      if (!kept) return fail("I wrote it, but I couldn't save it. Try again.");
      made = { id: kept.id, app: "note", title: kept.title, classId };
      line = `Saved to your ${kept.course} notes.`;
    } else {
      const items = (() => {
        try {
          return JSON.parse(localStorage.getItem("milo.briefItems") || "[]") as { title: string; course: string; due: string }[];
        } catch {
          return [];
        }
      })();
      const got = await (app === "sketch" ? window.milo.kit.sketch(request) : app === "sheet" ? window.milo.kit.table(request) : window.milo.kit.plan(request, items)).catch(() => null);
      if (left()) return;
      if (!got?.ok) return fail(got && !got.ok ? got.text : "That didn't work. Try again.");
      data = got.data;
      const empty = app === "sketch" && !(got.data as { graph?: unknown; svg?: unknown }).graph && !(got.data as { svg?: unknown }).svg;
      if (empty) return fail("I couldn't draw that one. Try describing it a little differently.");
      const kept = await window.milo.lib.save({ ...(o.over ? { id: o.over.id } : {}), app, title: got.data.title, data: got.data, classId }).catch(() => null);
      if (!kept) return fail("I made it, but I couldn't save it. Try again.");
      made = { id: kept.id, app, title: kept.title, classId: kept.classId };
      line = got.data.say || "Here it is.";
      if (land?.keep === "notes") line += (await madeToNote(window.milo, app, kept, cls)) ? ` Saved in your ${cls || "General"} notes.` : " I couldn't save it to your notes, but it's in your Library.";
    }
    if (left()) return;
    lastMade.current = { ...made, at: Date.now() };
    window.milo.convo.note({ type: "did", what: `Made “${made.title}”${cls ? ` for ${cls}` : ""}` });
    bb("made_at_home", { app, guide, filed: !!classId, keep: land?.keep ?? "", chars: textOf(app, data).length });
    window.milo.home.echo("made", { ...made, run: mine, show: land?.to === "chat" });
    if (land?.to === "screen") window.milo.home.echo("put_up", { id: Date.now(), made, classId });
    setMood("happy");
    await say(line);
    setBubble(null);
  };
  /** "What does the exam cover?" was his question about a study guide: their answer goes on with it. */
  const guideWaits = (text: string, spoken: boolean): boolean => {
    const g = guideAsked.current;
    if (!g || Date.now() - g.at > 3 * 60e3) return false;
    const t = text.toLowerCase();
    if (!/\b(?:chapters?|ch|units?|modules?|weeks?|lectures?|sections?)\.?\s*\d|\b(?:everything|all of it)\b/.test(t) || /\b(?:open|close|quiz|flash ?cards?)\b/.test(t)) return false;
    guideAsked.current = null;
    void makeAtHome("note", `${g.request} covering ${text}`, { spoken, land: g.keep, classId: g.classId });
    return true;
  };
  /** A small app of his asked for while they are in Aevos: made there. False: it opens as before. */
  const madeHere = (app: KitApp, raw: string, spoken: boolean): boolean => {
    const request = raw.trim();
    if (!newBaseRef.current || kitApp || !request || !(homeFront.current || Date.now() < homeQuietUntil.current)) return false;
    const land = carry.current && Date.now() - carry.current.at < 60e3 ? carry.current : null;
    if (homeAt.current?.screen && land?.to !== "chat" && !["notes", "pocket"].includes(app)) {
      const ask = forScreen(request) ?? (app === "sketch" ? { how: "ask" as const, text: request } : null);
      if (ask) return screenDo(ask, !!land?.keep, spoken), (carry.current = null), true;
    }
    if (app === "study" && land?.keep) {
      carry.current = null;
      window.milo.home.echo("said", "I'm making it in Study. When it's done it saves in your Library, not in your notes.");
      return false;
    }
    if (app === "study" || app === "pocket" || !makes(request) && app !== "sketch") return false;
    if (kitRef.current?.browses(request)) return false; // ("open my last sketch")
    carry.current = null;
    void makeAtHome(app === "notes" ? "note" : app, request, { spoken, land });
    return true;
  };
  /** "Add labels", "make the bars blue": the last thing he made in the chat, changed in place. */
  const changeMade = (ask: string, spoken: boolean): boolean => {
    const m = lastMade.current;
    if (!newBaseRef.current || !m || Date.now() - m.at > 10 * 60e3 || !["sketch", "sheet", "planner"].includes(m.app)) return false;
    const app = m.app as "sketch";
    void window.milo.lib.list({ classId: "all", app }).then((l) => {
      const it = l.find((x) => x.id === m.id);
      if (!it) return done(`I can't find “${m.title}” any more, so I can't change it.`, spoken);
      void makeAtHome(app, changeAsk(ask, app, it.title, it.data), { spoken, over: m });
    });
    return true;
  };
  // ---------- real files, made and changed in the chat (src/main/maker.ts) ----------
  /** They are in Aevos: typed there, or it is the window in front. */
  const atAevos = () => newBaseRef.current && (homeFront.current || Date.now() < homeQuietUntil.current);
  /** The chat in Aevos this belongs to: the one they typed it in, or the one they are looking at. */
  const chatNow = (text: string): PastChat | null => {
    const plain = (t: string) => t.replace(/ \(for [^()]+\)$/, "").trim(), l = savedChats().sort((a, b) => b.at - a.at), c = l[0], last = c?.messages.filter((m) => m.role === "user").at(-1), at = homeAt.current;
    if (c && last && plain(last.text) === plain(text)) return c;
    if (!atAevos()) return null; // (said over another window: no chat of theirs is meant)
    return at?.place === "chat" ? l.find((x) => x.id === at.chat) ?? (at.chat ? null : c ?? null) : null;
  };
  const FILES = ["doc", "slides", "sheet"];
  /** The newest document, slides or sheet in this chat. (`any`: whatever he made last in it) */
  const madeIn = (c: PastChat | null, any = false): Made | null => {
    const l = c?.messages.filter((m) => m.made && (any || FILES.includes(m.made.app))).at(-1)?.made ?? null, m = lastMade.current;
    return l ?? (!c && m && Date.now() - m.at < 30 * 60e3 && (any || FILES.includes(m.app)) ? m : null);
  };
  const madeAt = (c: PastChat | null) => c?.messages.filter((m) => m.made && FILES.includes(m.made.app)).at(-1)?.at ?? 0;
  const talkOf = (c: PastChat | null, text: string) => (c ? c.messages.filter((m) => m.role !== "work").map((m) => ({ role: m.role as string, text: m.text })) : messages.map((m) => ({ role: m.role === "user" ? "user" : "milo", text: m.content }))).filter((m, i, l) => !(i === l.length - 1 && m.role === "user" && m.text === text)).slice(-14);
  type FileRun = { ok: boolean; text?: string; say?: string; answer?: string; made?: Made; hand?: boolean };
  /** What he says about a file, into the chat it was asked in, wherever they are by now and however long it took. Out loud only when
   *  they asked out loud, or aren't in Aevos. */
  const tell = (line: string, spoken: boolean, chat: string | null, o: { made?: Made; run?: number; how?: string } = {}) => {
    progress.current.answered();
    const loud = spoken || !atAevos();
    fileSaid.current = { chat, text: line };
    window.milo.home.echo("file_say", { text: line, chat, more: [...fileRuns.current.values()].some((x) => x.chat === chat), ...o });
    setMood("happy");
    if (loud) (window.milo.home.echo("go_line", line), void say(line).then(() => setBubble(null)));
    else window.setTimeout(() => setMood("idle"), 1500);
  };
  const fileSaid = useRef<{ chat: string | null; text: string } | null>(null); // the last thing he said about a file
  /** What he is making, each on its own: two can go at once, and a change waits for what it changes. "Stop" empties it. */
  const fileRuns = useRef(new Map<number, { chat: string | null; ends: Promise<unknown> }>()), fileSeq = useRef(1_000_000);
  type Job = Record<string, unknown> & { do: "file_make" | "file_change" };
  /** One job, from the ask to the thing in the chat. */
  const runFile = async (text: string, spoken: boolean, job: Job | (() => Job | null)): Promise<Made | null> => {
    const mine = ++fileSeq.current, c = chatNow(text), chat = c?.id ?? null, first = typeof job === "function" ? [...fileRuns.current.values()].filter((x) => x.chat === chat).map((x) => x.ends) : [];
    let end = () => {};
    fileRuns.current.set(mine, { chat, ends: new Promise<void>((r) => (end = r)) });
    const left = () => !fileRuns.current.has(mine);
    try {
      progress.current.answered();
      setChatOpen(false);
      setMood("writing");
      lastFeature.current = "kit";
      window.milo.home.echo("making", { run: mine, chat });
      if (spoken || !atAevos()) void say(typeof job === "function" ? "On it." : "On it. It'll be in Aevos.");
      if (first.length) (window.milo.home.echo("step", "Finishing the one before it"), await Promise.allSettled(first));
      if (left()) return null;
      const j = typeof job === "function" ? job() : job;
      const classId = (c?.classId && nameOf(c.classId) ? c.classId : classHere(text)) ?? null, own = localStorage.getItem("milo.name") || "";
      const over = (line: string, o: { made?: Made; how: string }) => (fileRuns.current.delete(mine), tell(line, spoken, chat, { run: mine, ...o }));
      if (!j) return over("There's nothing here to change yet. Tell me what to make.", { how: "Nothing to change" }), null;
      const change = j.do === "file_change", r = (await window.milo.friends({ text, classId, className: nameOf(classId), name: own, history: talkOf(c, text), ...j }).catch(() => null)) as FileRun | null;
      if (left()) return null;
      // (stopped: what was waiting for it doesn't start either)
      if (r?.text === "Okay, I stopped.") (fileRuns.current.clear(), window.milo.home.echo("files_stop", true));
      if (!r?.ok) return over(r?.text ?? "Something broke on my side. Try that again.", { how: "Couldn't finish" }), null;
      if (r.answer) {
        setMessages((m) => [...m, { role: "assistant", content: r.answer!, at: Date.now() }]);
        lastReply.current = r.answer;
        return over(r.answer, { how: "Read it" }), null;
      }
      const made = r.made!;
      lastMade.current = { ...made, at: Date.now() };
      window.milo.convo.note({ type: "did", what: `${change ? "Changed" : "Made"} “${made.title}”` });
      bb("made_file", { app: made.app, change, filed: !!made.classId });
      let line = r.say ?? "Here it is.";
      if (j.google) {
        const g = await window.milo.friends<{ text: string }>({ do: "file_google", id: made.id, kind: made.app as never }).catch(() => null);
        line += g?.ok ? " It's in your Google Drive too." : ` ${(g as { text?: string } | null)?.text ?? "Google didn't take it, so it's here."}`;
      } else if (j.as) {
        // the kind of file they asked for, when it can be one
        const can = { doc: ["docx", "pdf"], slides: ["pptx", "pdf"], sheet: ["xlsx", "csv", "pdf"] }[made.app as "doc"] ?? [];
        const f = can.includes(String(j.as)) ? await window.milo.friends<{ name: string; text: string }>({ do: "file_save", id: made.id, kind: made.app as never, as: j.as }).catch(() => null) : undefined;
        if (f) line += f.ok ? ` ${f.name}: ${f.text}` : ` ${(f as { text?: string }).text ?? "I couldn't save the file."}`;
        else if (f === null) line += " I couldn't save the file. Press its name under it to try again.";
      }
      setMessages((m) => [...m, { role: "assistant", content: line, at: Date.now() }]);
      if (!homeOpen.current) (await Promise.resolve(window.milo.home.open()).catch(() => {}), await new Promise((ok) => setTimeout(ok, 2000)));
      over(line, { made, how: "Finished" });
      return made;
    } finally {
      fileRuns.current.delete(mine);
      end();
    }
  };
  const MY_NOTES = /\bmy (?:[\w&'-]+ ){0,4}notes\b/i;
  /** `line`: their words as they stand in the chat, which is how the chat is found. */
  const makeFile = async (ask: FileAsk, spoken: boolean, line: string) => {
    fileAsked(null);
    const c = chatNow(line), chat = c?.id ?? null, hasFiles = !!c?.files?.length && (c.filesAt ?? 0) > madeAt(c);
    // "make a presentation" with a file in the chat is about the file
    const a = ask.bare && !ask.open && hasFiles ? { ...ask, bare: false, from: true } : ask;
    if (a.bare) return fileAsked({ ask: a, at: Date.now(), ...(chat ? { chat } : {}) }), tell(whatFor(a), spoken, chat);
    const shelf = /[“"]/.test(line) ? namedIn(line, await window.milo.lib.list({ classId: "all" }).catch(() => [])) : undefined, notes = MY_NOTES.test(a.text);
    const from = shelf ? { id: shelf.id, app: shelf.app as Made["app"] } : a.from && !hasFiles && !notes ? madeIn(c, true) : null;
    // "save that as a PDF", "put it in Google Docs", "save it as a PowerPoint": the same thing in another file, with nothing written again
    const words = c ? (c.messages.filter((m) => m.role === "milo" && !m.made).at(-1)?.text ?? "") : lastReply.current;
    if (a.from && !notes && ((a.what === "doc" && !a.kind && (from || (!hasFiles && words))) || (from && from.app === a.what && a.what !== "doc" && (a.as || a.google) && /^\W*(?:\w+\W+){0,4}?(?:save|export|download|put|send|get|give|convert|turn|make)\b/i.test(a.text)))) return void sameThing(a, from, words, chat, spoken);
    // "turn that into slides", when all there is is what he said
    const said = a.from && !from && !hasFiles && !notes && words ? { said: words.slice(0, 40_000) } : {};
    void runFile(line, spoken, { do: "file_make", text: a.text, what: a.what, kind: a.kind, ids: shelf ? [] : c?.files?.map((f) => f.id) ?? [], google: a.google, as: a.as, ...said, ...(from ? { from: from.id } : {}) });
  };
  const sameThing = async (a: FileAsk, from: { id: string; app: Made["app"] } | null, said: string, chat: string | null, spoken: boolean) => {
    progress.current.answered();
    let m = from;
    if (!m) {
      const words = said.trim(), r = (await window.milo.friends({ do: "file_words", title: words.split(/[.\n]/)[0].replace(/[#*]/g, "").trim().slice(0, 80), text: words, classId: classHere(a.text) ?? null }).catch(() => null)) as FileRun | null;
      if (!r?.ok || !r.made) return tell(r?.text ?? "I couldn't make that into a file.", spoken, chat);
      m = r.made;
      lastMade.current = { ...r.made, at: Date.now() };
      tell(`Here it is as a document.${r.say ? ` ${r.say}` : ""}`, spoken && !a.as && !a.google, chat, { made: r.made });
      if (!a.as && !a.google) return;
    }
    const as = a.as || (m.app === "slides" ? "pptx" : m.app === "sheet" ? "xlsx" : "docx");
    if (m.app === "sketch") return tell("Press Picture under the drawing to save it as a file.", spoken, chat);
    const r = await window.milo.friends<{ name?: string; text: string }>(a.google ? { do: "file_google", id: m.id, kind: m.app as never } : { do: "file_save", id: m.id, kind: m.app as never, as }).catch(() => null);
    tell(r?.ok ? `${r.name ? `${r.name}: ` : ""}${r.text}` : (r as { text?: string } | null)?.text ?? "I couldn't save it. Try again.", spoken, chat);
  };
  /** Is there something here this line changes? The newest one in the chat, or a file they added since. */
  const targetFor = (id: string | null, text: string): { from?: string; ids?: string[] } | null => {
    const c = id ? savedChats().find((x) => x.id === id) ?? null : chatNow(text), files = c?.files ?? [];
    if (files.length && (c!.filesAt ?? 0) > madeAt(c)) return { ids: files.map((f) => f.id) };
    const m = madeIn(c);
    return m ? { from: m.id, ids: files.map((f) => f.id) } : files.length ? { ids: files.map((f) => f.id) } : null;
  };
  const changeHere = (text: string, spoken: boolean): boolean => {
    if (!newBaseRef.current || !atAevos()) return false;
    const c = chatNow(text), id = c?.id ?? null, going = [...fileRuns.current.values()].some((x) => x.chat === id);
    if (!going && !targetFor(id, text)) return false;
    void runFile(text, spoken, () => { const t = targetFor(id, text); return t && { do: "file_change", ...t }; });
    return true;
  };
  /** A whole paper pasted into the chat, with what to do to it: it becomes a document here, and that is changed. */
  const changePasted = async (text: string): Promise<boolean> => {
    const p = splitPasted(text);
    if (!p) return changeHere(text, false);
    const c = chatNow(text);
    const r = (await window.milo.friends({ do: "file_words", title: p.title, text: p.body, classId: c?.classId ?? classHere(p.ask) ?? null }).catch(() => null)) as FileRun | null;
    if (!r?.ok || !r.made) return false;
    void runFile(text, false, { do: "file_change", from: r.made.id, text: p.ask });
    return true;
  };
  /** His one question, kept where Home can see it too: the next line in that chat is the answer. */
  const fileAsked = (w: Wait | null) => {
    fileWait.current = w;
    try { if (w) localStorage.setItem("milo.fileAsked", JSON.stringify({ chat: w.chat ?? "", at: w.at })); else localStorage.removeItem("milo.fileAsked"); } catch { /* it still works from here */ }
  };
  /** "Make the second one shorter", with a paper just made in this chat: "the second one" is in it, not on the due list. */
  aboutFileRef.current = (text) => {
    if (!atAevos()) return false;
    const c = chatNow(text), w = fileWait.current, said = c?.messages.filter((m) => m.role === "milo").at(-1);
    return (!!w && (w.chat ?? null) === (c?.id ?? null)) || (!!c && (FILES.includes(said?.made?.app ?? "") || (fileSaid.current?.chat === c.id && fileSaid.current.text === said?.text)));
  };
  /** Everything about files in the chat, before the rest of the roads. True: taken. */
  const filesHere = (text: string, spoken: boolean, sure: boolean, typed: boolean): boolean => {
    if (!typed && !sure) return false; // (room talk makes nothing)
    const c = chatNow(text), chat = c?.id ?? null, w = fileWait.current, mine = w && ((w.chat ?? null) === chat || (!w.chat && Date.now() - w.at < 3 * 60e3)); // (asked out loud, before there was a chat)
    // "stop" while he is making something ends that, whatever else he had asked
    if (fileRuns.current.size && stopsIt(text)) {
      fileRuns.current.clear();
      fileAsked(null);
      window.milo.home.echo("files_stop", true);
      hush();
      void window.milo.paperStop();
      return tell("Okay, I stopped.", spoken, chat), true;
    }
    if (mine) {
      fileAsked(null);
      const r = answerTo(w, text);
      if (r && "drop" in r) return tell("Okay.", spoken, chat), true;
      if (r && "again" in r) return fileAsked({ ...w, at: Date.now() }), tell(r.again, spoken, chat), true;
      if (r) return bb("route_instant", { kind: "make_file", what: r.ask.what, waited: true }), void makeFile(r.ask, spoken, text), true;
    }
    if (lessonRef.current && spoken) return false;
    const here = typed || homeFront.current;
    if (here) {
      const last = madeIn(c), going = [...fileRuns.current.values()].some((x) => x.chat === chat);
      // "make it shorter" is about the paper when that is what was just talked about; "make the intro stronger" always is
      const said = c?.messages.filter((m) => m.role === "milo").at(-1), near = going || !c || !!(said && (said.made?.id === last?.id || (fileSaid.current?.chat === chat && fileSaid.current.text === said.text)));
      if (last && near && FILES.includes(last.app) && undoesIt(text)) {
        void window.milo.friends({ do: "file_undo", id: last.id }).then((r) => tell(!r.ok ? (r as FileRun).text ?? "There is nothing to undo on that one." : (r as FileRun).hand ? "Put back how it was before my change. What you typed after it went too. Say undo again to bring it all back." : "Put back how it was.", spoken, chat, r.ok ? { made: last } : {}), () => tell("I couldn't undo that.", spoken, chat));
        return true;
      }
      const more = last && anotherOne(text);
      if (more) {
        const kind = last.app === "slides" ? "slides" : last.app === "sheet" ? "spreadsheet" : "document", ask = /^(?:about|on|for|of)\b/i.test(more) ? more : `about ${more}`;
        return void makeFile({ ...(fileAsk(`make a ${kind} ${ask}`) ?? { what: last.app as "doc", kind: "", google: false, as: "" as const }), text, bare: false, open: false, from: false }, spoken, text), true;
      }
      if ((last || going) && !kitApp && (changesIt(text, { app: last?.app ?? "", title: last?.title, near }) || (last && near && asksIt(text))) && !splitPasted(text)) return bb("route_instant", { kind: "change_file", app: last?.app ?? "" }), changeHere(text, spoken);
      if (c?.files?.length && changesFile(text)) return bb("route_instant", { kind: "change_file", app: "file" }), changeHere(text, spoken);
    }
    const a = fileAsk(text);
    if (!a) return false;
    bb("route_instant", { kind: "make_file", what: a.what, bare: a.bare, from: a.from });
    if (here) return void makeFile(a, spoken, text), true;
    // out loud over another window: a long paper is still written live in Google Docs when Google is there
    if (a.what === "doc" && /paper|essay|article/.test(a.kind) && !a.bare) return void window.milo.google.status().then((g) => (g.connected ? startPaper(text) : makeFile(a, spoken, text)), () => makeFile(a, spoken, text)), true;
    return void makeFile(a, spoken, text), true;
  };
  /** "Now save it to my notes", "put that on my screen": the last thing he made or said. */
  const landLast = async (l: Landing, spoken: boolean) => {
    progress.current.answered();
    const at = homeAt.current, last = lastMade.current;
    // "it" is the newest thing: what he made, what he answered since, or the screen they opened since
    const m = last && Date.now() - last.at < 20 * 60e3 && last.at > lastAnswerAt.current && !(at?.screen && last.at < screenSince.current) ? last : null;
    if (at?.screen && l.keep && !l.to && !m && lastAnswerAt.current <= screenSince.current) return void screenDo({ how: "keep", text: "" }, true, spoken);
    const answer = lastReply.current.replace(/\*\*/g, "").trim();
    if (!m && !answer) return done("There's nothing to save yet. Ask me for something first.", spoken);
    const into = l.keepIn ? classSaid(l.keepIn) ?? m?.classId ?? at?.classId ?? null : m?.classId ?? at?.classId ?? null, cls = nameOf(into);
    if (l.to === "screen") {
      window.milo.home.echo("put_up", { id: Date.now(), classId: into, ...(m ? { made: m } : { title: "From Milo", text: answer }) });
      if (!l.keep) return done("It's going on your screen.", spoken);
    }
    if (l.to === "chat") {
      if (m) window.milo.home.echo("made", { ...m, show: true });
      if (m || !l.keep) done(m ? `Here's “${m.title}”.` : answer, spoken);
      if (!l.keep) return;
    }
    if (m && m.app !== "note" && into !== m.classId) await window.milo.lib.move(m.id, into).catch(() => null);
    if (l.keep === "class") return done(m ? `“${m.title}” is saved in ${cls || "your Library"}.` : (await keepAsNote(window.milo, { title: answer.split(/[.\n]/)[0].slice(0, 60), className: cls, text: answer })) ? `Saved in ${cls || "your Library"}, as a note.` : "I couldn't save it. Try again.", spoken);
    if (m?.app === "note") return done(`“${m.title}” is already in your ${cls || "General"} notes.`, spoken);
    const it = m ? (await window.milo.lib.list({ classId: "all", app: m.app as "sketch" }).catch(() => [])).find((x) => x.id === m.id) : null;
    const n = m ? it && (await madeToNote(window.milo, m.app as "sketch", it, cls)) : await keepAsNote(window.milo, { title: answer.split(/[.\n]/)[0].slice(0, 60), className: cls, text: answer });
    done(n ? `Saved to your ${cls || "General"} notes.` : "I couldn't save it. Try again.", spoken);
  };
  /** A line typed or said in Aevos that says where it should go, or that belongs on the screen they have open. */
  const landHere = (text: string, spoken: boolean, sure: boolean, typed: boolean): boolean => {
    const again = carry.current?.text === text && Date.now() - carry.current.at < 2000; // (the ask on its own, coming by once more)
    if (!again) carry.current = null;
    if (!(typed || homeFront.current) || kitApp || lessonRef.current || tool || quiz || researchQ) return false;
    const at = homeAt.current;
    let l = again ? carry.current! : takeLanding(text);
    if (!l.text) return void landLast(l, spoken), true;
    const named = l.keep ? null : saveInClass(text), into = named ? classSaid(named.cls) : undefined;
    if (named && into && !named.rest && (lastMade.current && Date.now() - lastMade.current.at < 20 * 60e3 || lastReply.current)) return void landLast({ text: "", keep: "class", keepIn: named.cls, to: "" }, spoken), true;
    if (named && into && makes(named.rest)) l = { text: named.rest, keep: "class", keepIn: named.cls, to: "" };
    const ask = l.to !== "chat" && (at?.screen || l.to === "screen") ? forScreen(l.text) : null;
    if (ask && at?.screen) return (carry.current = null), screenDo(ask, !!l.keep, spoken), true;
    if (ask) {
      // no screen is open: theirs for this class is opened first, and then it does it
      const k = classHere(text);
      bb("route_instant", { kind: "screen_first" });
      return void goAevos({ place: "screen", ...(k ? { cls: nameOf(k) } : {}) }, text, spoken, sure, `${l.text}${l.keep ? " and save it to my notes" : ""}`), true;
    }
    if (wantsClassGuide(l.text) && !/\b(?:sources|google docs?|research)\b/i.test(l.text)) {
      bb("route_instant", { kind: "study_guide" });
      return void makeAtHome("note", l.text, { spoken, land: l }), true;
    }
    if (again || !(l.keep || l.to) || !makes(l.text)) return false;
    // the ask on its own goes the usual way; where it goes comes along
    carry.current = { ...l, at: Date.now() };
    fromHome.current = true; // (their words are in the chat already)
    routeNow(l.text, spoken, sure);
    return true;
  };
  /** "Explain it and save it to my notes": his answer is kept once he has really given it. Taken now, for this ask only. */
  const keepAnswer = (): KeepAnswer | undefined => {
    const l = carry.current;
    carry.current = null;
    if (!l?.keep) return undefined;
    const cls = nameOf(classSaid(l.keepIn) ?? classHere(l.text) ?? null);
    let saving: Promise<unknown> | null = null;
    return {
      got: (text) => void (saving = keepAsNote(window.milo, { title: l.text.replace(/\s*\(for [^()]+\)$/, "").slice(0, 80), className: cls, text: text.trim() })),
      tell: async () => {
        if (saving) done((await saving) ? `Saved to your ${cls || "General"} notes.` : "I couldn't save that to your notes. Try again.", false);
      },
    };
  };
  const lastAnswer = () => (researchThread.current.at(-1)?.a || lastSaid.current || "").replace(/\*\*/g, "");

  /** "Milo, move to the bottom left": go there and make it his new spot. */
  const moveMilo = (where: string) => {
    progress.current.answered(); // (something shows right away: no progress line)
    let w = where;
    if (w === "away") w = posRef.current.x > window.innerWidth / 2 ? "bottom-left" : "bottom-right";
    try {
      localStorage.setItem("milo.home", w);
    } catch {
      /* ignore */
    }
    setMood("happy");
    moveTo(spot(w)).then(() => {
      sw.mark("done");
      setBubble("Got it, I'll hang out here.");
      setTimeout(() => setBubble((b) => (b === "Got it, I'll hang out here." ? null : b)), 2200);
      setMood("sitting");
    });
  };

  // If ElevenLabs stops working, say why once (in the backup voice).
  useEffect(() => {
    tts.setVoiceTroubleHandler((why) => {
      const msg =
        why === "quota"
          ? "Heads up: I'm out of ElevenLabs credits, so I'm using my backup voice and can't hear you until they're topped up. You can still type to me."
          : "Heads up: ElevenLabs rejected my key, so I'm using my backup voice.";
      setMessages((m) => [...m, { role: "assistant", content: msg }]);
      setBubble(msg);
      setTimeout(() => setBubble((b) => (b === msg ? null : b)), 9000);
    });
  }, []);

  // Wire up the microphone once.
  useEffect(() => {
    const e = ears.current!;
    e.onLevel = (l) => {
      levelRef.current = l;
      setLevel(l);
    };
    // The card each line saw (W2 round 12): when a line STARTS (the Ears report its start with its number), the text on
    // the "Got it" card is noted under that number; the line's words come back with the same number and carry that
    // text through take and handle to the go. A card that came or changed while the student talked, while the line
    // waited in the queue, or during its name check, is never what that line's "go" approves.
    const shownAt = new Map<number, string>();
    e.onLineStart = (line) => {
      if (shownAt.has(line)) return;
      shownAt.set(line, pendingRef.current?.text ?? "");
      if (shownAt.size > 16) shownAt.delete(shownAt.keys().next().value as number); // (lines that never came back)
    };
    /** The card text noted when this line began ("" = none, or the start was never reported: the go approves nothing). */
    const shownFor = (line?: number): string => {
      if (!line) return "";
      const t = shownAt.get(line) ?? "";
      shownAt.delete(line);
      return t;
    };
    e.onState = (st) => {
      // mic off, hands-free off, auto-pause, quit: all end in "off", and no go-ahead window survives that
      if (st === "off") wakeFlow.current?.cancel();
      // A push-to-talk turn just ended: switch hands-free back on.
      if (st === "off" && restoreHandsFree.current) {
        restoreHandsFree.current = false;
        e.setMode("always");
        return;
      }
      setEarState(st);
      if (st === "hearing" && answerUntil.current && Date.now() < answerUntil.current) {
        answerUntil.current = Date.now() + 12000; // you're answering: don't cut you off mid-word
        followUntil.current = Math.max(followUntil.current, answerUntil.current);
      }
      if (st === "hearing") wakeFlow.current?.lineStarted(); // inside the go-ahead window: this line is the request
      if (st === "hearing" && (e.mode !== "always" || Date.now() < followUntil.current)) setMood("listening");
      if (st === "timeout") {
        setHeard(null);
        setMood((m) => (m === "listening" ? "idle" : m));
      }
    };
    let inFlight = false;
    let waitNudgedAt = 0; // (his "say Milo" line while he waits: when it was last said, W2 round 13)
    let waitSkipAt = 0; // (W2 round 16: when a line with "Milo" in it last skipped that limit: at most once per 30 s)
    /** opened: the line came on a mic Milo opened to hear it ("once" mode, his own reopen included): it is for him,
     *  but only push-to-talk (the student's own press) or "Milo" heard makes it trusted (W2 round 9). */
    /** pendingShown: the card's text when this line began (shownFor), carried with the line to the go (W2 round 12). */
    type Heard = { wav: ArrayBuffer; text?: string; pushToTalk: boolean; forced: boolean; heardWake?: boolean; opened?: boolean; pendingShown?: string };
    const queued: Heard[] = []; // waiting utterances, in order (never drop any)
    e.onPause = (p) => setPause(p);
    e.onDebug = (ev, d) => window.milo.log("ears", ev, d);
    // Hands-free privacy gate: "Milo" is checked ON this Mac before anything goes to the cloud (src/renderer/ears.ts).
    e.wakeCheck = (wav, cmds) => window.milo.wakeCheck(wav, cmds);
    e.prepareCheck = () => void window.milo.wakePrepare?.().catch(() => {});
    // A lesson's parts are up: "next", "go back", "repeat that", "just do part C" work with no "Milo", heard ON this
    // Mac (Dec 6: hands-free dropped "next" after "Ready for part B?" and Jake had to click). Nothing is sent.
    e.commands = () => commandCtx({ lesson: !!lessonRef.current && !!partCtl.current, multi: !!partCtl.current?.multi, waiting: !!partCtl.current?.waiting(), answering: awaitingRef.current.on });
    // What a line said over him is judged against, on this Mac: the lesson's own words (its topic, the problem's
    // text, his last line). And what happens when the Mac says the line is for him.
    // (not his own last line: his own words coming back must never count as "about the lesson")
    e.lessonAbout = () => `${lessonRef.current?.topic ?? ""} ${lessonText.current.slice(0, 900)}`;
    e.onLessonLine = (text, heard) => {
      e.bargedAt = 0;
      void lessonLineRef.current(text, "barge", heard);
    };
    e.onLocalCommand = (cmd) => {
      if (cmd === "slower" || cmd === "faster" || cmd === "normal_speed") {
        // Said in a lesson with no name, on this Mac. Said over him: he stopped (the barge-in), so he says it changed
        // and waits for "keep going" (afterSpeedChange). Not said over him: a short note shows, so a change nobody
        // asked for is seen. (Dec 9 / 10 reviews.)
        e.bargedAt = 0;
        bb("route_instant", { kind: "talk_speed", dir: cmd, how: "on_mac", cut: interrupted.current });
        const dir = cmd === "slower" ? -1 : cmd === "faster" ? 1 : 0;
        void setTalkSpeed(dir).then((line) => {
          if (cutRef.current && Date.now() - cutRef.current.at < 20000) return void afterSpeedChange(line);
          setBubble(line);
          setTimeout(() => setBubble((b) => (b === line ? null : b)), 4000);
        });
        return;
      }
      if (cmd === "resume") {
        bb("route_instant", { kind: "resume", how: "on_mac" });
        e.bargedAt = 0;
        return void lessonLineRef.current("keep going", "mac");
      }
      if (cmd === "stop") {
        // "Stop" / "wait" / "hold on" with no name, heard on this Mac while a lesson is up: he stops, and stays
        // stopped (Dec 7, Jake: he stopped, then started the same line again).
        bb("route_instant", { kind: "hush", how: "on_mac" });
        e.bargedAt = 0;
        resumeRef.current = null; // (he never picks the line up by himself...)
        hush();
        pauseLessonRef.current(); // (...but the place is kept, so "keep going" works. Dec 8 review.)
        return;
      }
      const nav = commandNav(cmd);
      if (!nav || !partCtl.current) return;
      bb("route_instant", { kind: "lesson_nav", nav: nav.kind, how: "on_mac" });
      partCtl.current.nav(nav);
    };
    // ...and first by the wake engine, Milo's own model on this Mac (a fraction of a second; src/main/wakeEngine.ts).
    // (Quiet hours used to pause it; now they only silence the chime.)
    e.wakeEngine = (pcm, at) => window.milo.wakeFeed(pcm, at);
    e.wakeEngineReset = () => window.milo.wakeReset();
    // Quiet hours only silence the chime. The fast name detector stays on (Dec 7: it was off 11pm to 8am, exactly
    // when students study, so "Hey Milo" took 2 to 7 s to register and he looked deaf).
    e.enginePaused = () => false;
    e.afterWake = () => !!wakeFlow.current?.inLine();
    // (a card left on screen doesn't count: it can sit there through a whole class)
    e.isAddressed = () => inFollow() || (!!answerUntil.current && followOpen({ now: Date.now(), until: answerUntil.current, lastTrustedAt: lastTrustedAt.current })) || !!wakeFlow.current?.open();
    // "Milo" heard on this Mac: chime and the listening state at once (both looks follow the mood: the old look's
    // listening pose, the new look's "listen" moment with the rim on the mic level). Said alone: 8 s to go ahead.
    const wf = (wakeFlow.current = new WakeFlow({
      now: () => Date.now(),
      // (sounds off, Milo's voice off, or quiet hours: no chime, the listening state alone shows he woke)
      chime: () => {
        if (chimeAllowed({ sounds: soundsOn(), voice: voiceRef.current, ...quietPrefs.current, hour: new Date().getHours() })) sfx.chime();
      },
      listening: () => {
        setHeard(null);
        setHearingDots(false); // (he woke: the live words, or the heard bubble, take it from here)
        setMood("listening");
      },
      relax: () => {
        setHearingDots(false);
        setMood((m) => (m === "listening" ? "idle" : m));
      },
      trust: () => {
        trustNow();
        lastAddressedAt.current = Date.now();
        return lastTrustedAt.current;
      },
      openWindow: (ms) => {
        armFollow(ms); // (only ever after trust() just above: "Milo" was heard on this Mac; clamped to the chain limit)
        wokeAt.current = Date.now();
      },
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (t) => window.clearTimeout(t as number),
      log: bb,
    }));
    e.onWake = (alone, fuzzy, unproven) => {
      if (testDeaf.current) return;
      lastWakeAt.current = Date.now();
      progress.current.stop(); // "Milo, ..." just started: the last request's progress line must not cut it off
      missHint.current.heard();
      if (alone && !fuzzy && !unproven) e.learnVoice(); // that was you, so remember how loud you are
      // (a misheard name, or a wake-engine hit whisper hasn't backed yet: chime and one go-ahead line, but no trust
      // and no follow window)
      wf.wake(alone, fuzzy, unproven);
    };
    // whisper on this Mac heard the exact name behind the engine's wake: now it counts as the student's
    e.onWakeProven = () => {
      if (!testDeaf.current) wf.proven();
    };
    // ...or it heard no name at all (a false wake): the window that wake opened closes
    e.onWakeRefused = () => {
      setHearingDots(false);
      wf.refuse();
    };
    // Probably "Milo": he looks like he's listening while the check on this Mac runs (nothing sent, no chime). If no
    // wake follows, he relaxes. (Dec 7: 2.3 s of no reaction after every "Hey Milo")
    e.onMaybeName = (score) => {
      if (testDeaf.current || speakingRef.current || pendingRef.current) return;
      bb("maybe_name", { score: +score.toFixed(2) });
      const at = Date.now();
      maybeAt.current = at;
      // only from a resting pose (never over thinking, a lesson or a card), and remembered, so the relax below only
      // undoes what this set
      let mine = false;
      setMood((m) => {
        mine = m === "idle" || m === "sitting";
        return mine ? "listening" : m;
      });
      setHearingDots(true); // the "I hear you" dots under him while it's checked (no words: nothing has been sent)
      window.setTimeout(() => {
        if (maybeAt.current !== at) return; // a newer one took over
        maybeAt.current = 0;
        setHearingDots(false);
        if (lastWakeAt.current >= at || !mine || awaitingNow.current()) return; // he woke, or he's waiting for an answer
        setMood((m) => (m === "listening" && earStateRef.current !== "hearing" ? "idle" : m));
      }, MAYBE_HOLD_MS);
    };
    // a card waiting for the student's OK: lines are checked on this Mac for the exact wake word ("Milo, go")
    e.needCheck = () => !!pendingRef.current?.needsOk;
    // He was talked over during a lesson (he stopped at once, on this Mac) and the line was not for him: no
    // "Milo" in it, so it went nowhere. Before, he then sat silent in the middle of the lesson for good. Now one
    // short line says how to reach him. Nothing about what was said is known here, and nothing is sent.
    const talkedOver = (): boolean => {
      if (!(e.bargedAt && Date.now() - e.bargedAt < 20000 && interrupted.current && lessonRef.current && partCtl.current)) return false;
      e.bargedAt = 0;
      bb("barge_dropped", {});
      void say(BARGE_HINT, { noBarge: true, aside: true }).then(() => setBubble(null));
      return true;
    };
    e.onDropped = (d) => {
      wf.lineDropped();
      if (talkedOver()) return;
      if (testDeaf.current || !missHint.current.dropped({ now: Date.now(), level: d.level, userLevel: d.userLevel, gated: d.gated })) return;
      bb("miss_hint", {});
      setBubble(MISS_HINT);
      setTimeout(() => setBubble((b) => (b === MISS_HINT ? null : b)), 7000);
    };
    e.onWakeUnavailable = () => {
      if (wakeWarned.current) return;
      wakeWarned.current = true;
      bb("wake_check_unavailable", {});
      const msg = "My ears are still getting ready on this Mac, so \"Hey Milo\" won't work for a few minutes. Press ⌘⇧Space to talk to me.";
      setBubble(msg);
      setTimeout(() => setBubble((b) => (b === msg ? null : b)), 9000);
    };
    e.onBargeIn = () => {
      bb("interrupted_by_voice", { saying: lastSaid.current.slice(0, 80), working: workingRef.current });
      interrupted.current = true;
      cutRef.current = { line: lastSaid.current, at: Date.now() };
      tts.stop();
      setSpeaking(false);
      setBubble(null);
      setMood("listening");
      // what you say next is for Milo, no "Hey Milo" needed (push-to-talk only: in hands-free the line must say "Milo")
      if (e.mode !== "always") armFollow(12000);
    };
    const take = async (h: Heard) => {
      if (inFlight) {
        queued.push(h);
        return;
      }
      inFlight = true;
      try {
        await handle(h.wav, h.pushToTalk, h.forced, h.text, h.heardWake, h.opened, h.pendingShown);
      } finally {
        inFlight = false;
        goAheadTurn.current = false;
        const q = queued.shift();
        if (q) take(q);
      }
    };
    e.onUtterance = (wav, pushToTalk, forced, heardWake, line) => {
      const pendingShown = shownFor(line);
      if (!testDeaf.current) take({ wav, pushToTalk, forced, heardWake, opened: e.mode === "once", pendingShown });
    };
    // Smart ears: the words are already transcribed (and Flux decided you were done).
    e.onTranscript = (text, pushToTalk, forced, wav, heardWake, line) => {
      const pendingShown = shownFor(line);
      // the live words (if they were showing) turn solid: that's the whole line
      if (liveShown.current && text.trim()) {
        setLive(text.length > 140 ? "…" + text.slice(-140) : text);
        setLiveFinal(true);
        finalShown.current = true;
      } else setLive(null);
      liveShown.current = false;
      if (testDeaf.current) return;
      take({ wav, text, pushToTalk, forced, heardWake, opened: e.mode === "once", pendingShown });
    };
    // Your words, live, while you're still talking: only after a wake ("Milo" heard on this Mac in this line, or the
    // request said in the window it opened) or push-to-talk. Nothing for a line without a wake.
    e.onPartial = (t) => {
      if (!t.trim()) {
        // (the mic threw the line away: a wake whisper refused) the words go at once
        if (liveShown.current) setLive(null);
        liveShown.current = false;
        return;
      }
      const show = showLiveWords({ pushToTalk: e.mode === "once", wokeLine: e.wokeLine, goAheadLine: !!wakeFlow.current?.inLine() });
      if (!show || testDeaf.current) return;
      liveShown.current = true;
      setLiveFinal(false);
      setLive(t.length > 140 ? "…" + t.slice(-140) : t);
    };
    window.milo.fluxAvailable().then((ok) => e.setSmart(ok));
    const offFlux = window.milo.onFlux((ev) => {
      e.handleFlux(ev);
      if (ev.type === "end" || ev.type === "closed") {
        const ms = finalShown.current ? 2500 : 400; // the solid words stay a moment while he thinks
        finalShown.current = false;
        setTimeout(() => setLive(null), ms);
      }
    });
    const handle = async (wav: ArrayBuffer, pushToTalk: boolean, forced: boolean, already?: string, heardWake = false, opened = false, pendingShown = "") => {
      // Surely for Milo: push-to-talk, or "Milo" heard on this Mac. Anything else (a follow-up window, a barge-in)
      // may be someone else in the room: it can't open new windows, and its words stay out of the log.
      // The request said right after "Hey Milo" (the go-ahead window): it goes straight through, once. It has no
      // "Milo" in it, so it could be anyone near the mic: like any follow-window line it isn't "trusted" (its words
      // stay out of the log, no clip, it can't open new windows), and it can't start a changing action on its own.
      const goAhead = !pushToTalk && !heardWake && !!wakeFlow.current?.takeLine();
      goAheadTurn.current = goAhead;
      if (heardWake) wakeFlow.current?.close();
      if (pushToTalk) missHint.current.heard();
      const trusted = pushToTalk || heardWake;
      if (trusted) trustNow();
      else {
        turnTrusted.current = false;
        window.milo.quietLog(60_000);
      }
      if (trusted) (typedAsk.current = false), (lastAsked.current = Date.now());
      if (heardWake) (micStopped.current = false), (e.timeUp = false);
      // you were clearly talking to Milo ("Milo" heard on this Mac counts even if the cloud spells it differently)
      // (opened: a mic Milo reopened himself to hear the answer. The line is for him, as before, but not trusted)
      const direct = pushToTalk || opened || !!pendingRef.current || inFollow() || heardWake || goAhead;
      const longEnough = e.voicedFrames * 1024 > 16000 * 1.0; // over ~1s of real talking
      if (direct) {
        setEarState("thinking");
        setMood("thinking");
      }
      smartTurn.current = already != null;
      // the card's text captured when this line STARTED (the Ears' start report) and carried with the line through
      // take's queue to here: a spoken "go" approves only that text, never a card that came or changed while the
      // student talked, while the line waited, during its name check or during the STT await (W2 round 12)
      const shownCard = pendingShown;
      const r = already != null ? { ok: true as const, text: already } : await window.milo.stt(wav);
      // (W2 round 9: another line's handle may have run during that await and set the turn's trust for itself: from
      // here on this line's own trust is the live one again)
      turnTrusted.current = trusted;
      setEarState(e.mode === "off" ? "off" : "waiting");
      if (!r.ok) {
        setMood((m) => (m === "thinking" ? "idle" : m));
        // Only complain if you were talking to him directly; stay quiet about background noise.
        if (direct || longEnough) {
          await say(r.text === "busy" ? "Sorry, I missed that. Say it one more time?" : r.text);
          setBubble(null);
          if (r.text === "busy") {
            await listen();
            if (pushToTalk) e.claim(); // (the student's own retry stays push-to-talk; a line that was not stays auto)
          }
        }
        return;
      }
      let text = r.text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"'); // "What’s" -> "What's" so every command matches
      const addressed = stripWake(r.text, true).woke;
      // Only listening because he just spoke, and it sounds like room chatter, not you: let it go.
      // Right after his ding, a short answer ("not now", "do it for me") is for him, never background.
      // ...and an answer to his "teach it, or do it?" is for him too, with or without "Milo"
      const answering = (!!answerUntil.current && Date.now() < answerUntil.current + 3000 && (!!parseAnswer(text) || (!!offerRef.current && !!parseOfferAnswer(text)))) || opening.current.answers(text, Date.now());
      // While he waits on the answer to his check question (W2 round 12): an untrusted line (no "Milo" heard on this
      // Mac, no press of the student's) never makes, adds to, corrects, merges or joins a card, and an answer (a number,
      // a yes / no, "no it doesn't") is never glued onto a card or taken as its go, cancel or correction: it goes on
      // alone and is graded. (waitHold: this line keeps off every card road below.)
      const waitingNow = !!lessonRef.current && awaitingRef.current.on;
      // (W2 round 13: read on the line with the name already stripped, "Milo, go" is "go". A go word is never an
      // answer, nor is "copy that" with a card up (the card's go). A bare yes / no is an answer only to a yes / no
      // check question: to "what is the expense?" a "yes" is the card's go, never graded.)
      // (W2 round 17: read on the line as said AND on the string routeRef will route, stripFiller(stripGo(t)): "um
      // opened my email" is "open my email" to routeRef, so it is not his answer. One decision, made here, carried
      // with the line to routeNow: waitAnswerLine)
      const answerRead = (s: string, whole: string) => {
        const kind = parse(s, { inLesson: true, awaitingAnswer: true, pendingAsk: openAsk(), ...answerCtx(true), trusted }).kind;
        if (!["answer", "yes", "no"].includes(kind)) return false;
        return yesNoCheck(answerKey()) || (kind === "answer" && !BARE_YES_NO.test(whole.trim()));
      };
      const answersHim = (t: string) => {
        if (!waitingNow || isBareGo(t) || (!!pendingRef.current && /^copy that[.!]*$/i.test(t.trim()))) return false;
        const routed = stripFiller(stripGo(t));
        return answerRead(stripGo(t), t) && !!routed && answerRead(routed, routed);
      };
      // (set again once the name is stripped from the line, below)
      let waitHold = waitingNow && (!trusted || answersHim(text));
      /** Such a line that would have gone on a card: nothing is made or sent, and he says how (never silence). At
       *  most once per 30 s (a noisy room never hears it over and over). */
      const waitNudge = () => {
        setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
        if (Date.now() - waitNudgedAt < WAIT_NUDGE_EVERY_MS) {
          // (W2 round 16: a line with "Milo" in it may skip the limit at most once per 30 s, so a noisy room saying
          // "Milo" never hears it over and over; one that may not skip still shows the line, never silence)
          if (!addressed || Date.now() - waitSkipAt < WAIT_NUDGE_EVERY_MS) {
            bb("wait_needs_name_quiet", { chars: text.length }); // (never the words)
            if (addressed) {
              setBubble(WAIT_NEEDS_NAME);
              setTimeout(() => setBubble((b) => (b === WAIT_NEEDS_NAME ? null : b)), 5000);
            }
            return;
          }
          waitSkipAt = Date.now();
        }
        waitNudgedAt = Date.now();
        bb("wait_needs_name", { chars: text.length }); // (never the words)
        void say(WAIT_NEEDS_NAME).then(() => setBubble((b) => (b === WAIT_NEEDS_NAME ? null : b)));
      };
      /** While he waits, a line with no name (or not his answer) that would have gone on a card, joined or merged: it
       *  gets what it gets with no card and no recent command, what the lesson decider gives it on this Mac
       *  (decideOnMac, as a line with no name): his "say Milo, then your answer", a new explanation, nothing, or a
       *  stop (that also takes the card down), all decided on this Mac. The card is never changed or approved. Only
       *  a line the decider has nothing for gets his "say Milo" line (W2 round 13). */
      const waitRoad = () => {
        const st = (lessonState() ?? { plan: { problem: "", parts: [] }, cur: 0, waiting: false, canResume: false, awaitingAnswer: true, ...answerCtx(true) }) as Parameters<typeof decideOnMac>[1];
        const mac = decideOnMac(text, st, false);
        // (a line the decider has nothing for is never sent on to be graded from here: its words stay on this Mac.
        // His answers, read above, are graded on their own road)
        if (!mac) return waitNudge();
        bb("wait_to_lesson", { do: mac.do, cardUp: !!pendingRef.current });
        if (mac.do === "stop" && pendingRef.current) cancelPending();
        followUntil.current = 0;
        turnTrusted.current = false;
        return void lessonLineRef.current(text, "mac");
      };
      // The rest of what you were just saying (you paused, the first half already ran): join them and redo it.
      // (W2 round 11: a trusted line never joins an untrusted one: it goes on alone with its own trust)
      if (direct && !addressed && !pendingRef.current && lastCommand.current && Date.now() - lastCommandAt.current < 6000 && !isBareGo(text) && /(?:\b(um+|uh+|uhm|er|like|so|and)[.,]*|,)$/i.test(lastCommand.current.trim()) && lastCommandSure.current) {
        // (W2 round 12: while he waits, an answer never joins: it goes on alone and is graded; a line with no name that
        // is not one never joins either: he says how, and nothing of it leaves this Mac)
        if (waitHold && !answersHim(text)) return waitRoad();
        if (!waitHold) {
          const joined = `${lastCommand.current.replace(/[\s,]*(?:\b(um+|uh+|uhm|er|like|so|and)[.,]*)?$/i, "")} ${text}`.trim();
          bb("joined_rest", { first: lastCommand.current.slice(0, 80), rest: text.slice(0, 80) });
          hush();
          setPendingCmd(joined, true, trusted && lastCommandSure.current); // (sure only if both halves were)
          return;
        }
      }
      // (a line on a mic Milo reopened himself to hear the answer is never let go as background: before W2 round 9 it
      // counted as push-to-talk, so "2400" said there was always heard. It is still not trusted)
      if (ignoreAsBackground(text, { direct, pushToTalk, forced, heardWake, goAhead, pending: !!pendingRef.current, addressed, answering: answering || opened, justWoke: Date.now() - wokeAt.current < 15000 })) {
        bb("ignored_background", { chars: text.length }); // not for Milo: never what was said
        followUntil.current = 0;
        setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
        setEarState(e.mode === "off" ? "off" : "waiting");
        return;
      }
      wokeAt.current = 0; // only the first thing said after "Yeah?" gets the pass
      // the words go in the log only when they were for Milo; anyone else in the room is just a length
      bb("heard", { ...(trusted ? { text } : { chars: text.length }), direct, addressed, trusted, pushToTalk, forced, followWindow: inFollow(), cardUp: !!pendingRef.current }); // you said "Milo" again: that's a NEW command, not more of the last one
      progress.current.stop(); // a new line: the last request's progress line is moot
      sw.begin(); // the timing marks of this request start here (src/main/latency.ts)
      if (direct || addressed) {
        lastAddressedAt.current = Date.now();
        if (trusted) window.milo.saveClip(wav, true); // debug mode only (off by default); only a line surely for Milo
      }
      // Did Milo just hear HIMSELF? (Speakers leaking into the mic right after an "interruption".)
      // (a lesson control or a "stop" is the student, whatever words it shares with his line)
      const theirs = !!lessonSays(stripGo(text)) || /^(?:milo[ ,]*)?(?:stop|wait|hold on|pause|quiet|be quiet)\b/i.test(text.trim());
      if (Date.now() - e.bargedAt < 20000 && !theirs && isEcho(text, lastSaid.current)) {
        bb("ignored_own_echo", { heard: text, said: lastSaid.current.slice(0, 80) });
        e.selfInterrupted(); // (his own voice set that off: the bar goes above it)
        e.bargedAt = 0;
        followUntil.current = 0;
        setEarState(e.mode === "off" ? "off" : "waiting");
        // It was a false alarm: finish what he was saying, then carry on.
        const cut = lastSaid.current;
        interrupted.current = false;
        if (cut) await say(cut, { noBarge: true });
        const r = resumeRef.current;
        resumeRef.current = null;
        if (r) r();
        else {
          setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
          setTimeout(() => setBubble((b) => (b === cut ? null : b)), 2500);
        }
        return;
      }
      if (!direct) {
        // Hands-free: only act when you start with "Milo".
        const w = stripWake(text, true);
        if (!w.woke) {
          // A lesson control with no "Milo" is still a control, as it is when the Mac hears it by itself.
          // Dec 7, Jake: "he doesn't respond to the first next, it's always the second". Right after "Ready for
          // part B?" his answer window was open when the line began, so the line went to live words; by the time
          // the words came back the window had closed, and "Next." was thrown away as "no wake word".
          const ctx = commandCtx({ lesson: !!lessonRef.current && !!partCtl.current, multi: !!partCtl.current?.multi, waiting: !!partCtl.current?.waiting() });
          // (while he waits on the answer to his check question, "wait" / "hold on" is the student thinking, not a stop,
          // as in the lesson decider: it is ignored like any other line with no name. W2 round 5)
          const thinking = awaitingRef.current.on && isThinkingTalk(text);
          if (ctx && !thinking && text.trim().split(/\s+/).length <= 4 && isStop(text)) {
            // ("Stop." is a control too: it stops him here, as it does when the Mac hears it by itself)
            bb("route_instant", { kind: "hush", how: "heard_no_name" });
            return void pauseLessonRef.current();
          }
          // (L2, Dec 12: controlLine keeps the side-talk rule itself: "back up" / "again" with no name move nothing
          // unless he is waiting on his own question)
          const ctl0 = ctx ? controlLine(text, ctx.waiting) : null;
          const ctl = ctl0 && (!ctx?.single || ctl0.kind === "repeat") ? ctl0 : null; // (no parts: no moves)
          if (ctl && partCtl.current) {
            bb("route_instant", { kind: "lesson_nav", nav: ctl.kind, how: "heard_no_name" });
            setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
            return void partCtl.current.nav(ctl);
          }
          bb("ignored_no_wake_word", { chars: text.length }); // ignored, no wake word: never what was said
          setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
          return;
        }
        e.learnVoice(); // that was you, so remember how loud you are
        if (!w.rest) {
          // Just "Hey Milo": chime and show "Yeah?" without talking, so his ears stay open for your command.
          setMood("listening");
          armFollow(15000); // "Milo" ... (pause) ... command: people take a breath
          wokeAt.current = Date.now();
          sfx.chime();
          setHeard(null);
          setBubble("Yeah?");
          setTimeout(() => setBubble((b) => (b === "Yeah?" ? null : b)), 4000);
          return;
        }
        text = w.rest;
      } else {
        const sw = stripWake(text);
        if (sw.woke && !sw.rest.replace(/[^a-z0-9]/gi, "")) {
          // Just "Milo." — he's listening, wait for the actual command.
          setMood("listening");
          armFollow(10000);
          wokeAt.current = Date.now();
          sfx.chime();
          setBubble("Yeah?");
          setTimeout(() => setBubble((b) => (b === "Yeah?" ? null : b)), 4000);
          return;
        }
        text = sw.rest || text;
        if (text) e.learnVoice();
      }
      if (!text) return;
      // "Milo, quit" / "stop listening": always first, whatever else is going on
      {
        const c = controlWords(text);
        if (c) return void controlRef.current(c, true);
      }
      e.bargedAt = 0; // (they said something after talking over him: nothing later is "his own echo" of that line)
      // Two people talking, on a mic opened for one request: nothing in it is an order, and the mic goes off.
      if (pushToTalk && !addressed && roomTalk(text)) {
        bb("room_talk", { chars: text.length });
        closeTalk("room_talk");
        if (pendingRef.current) cancelPending();
        const line = "That sounded like a conversation, so I stopped listening.";
        setBubble(line);
        setTimeout(() => setBubble((b) => (b === line ? null : b)), 4000);
        return;
      }
      // (W2 round 13: the answer check reads the line with the name stripped: "Milo, go" is a go, never an answer)
      waitHold = waitingNow && (!trusted || answersHim(text));
      // E) "...never mind" / "cancel that" at the end cancels the whole thing.
      if (/(never ?mind|forget it|scratch that|cancel( that| it)?|don'?t do (it|that))[.!]*$/i.test(text.trim())) {
        bb("cancelled_by_speaker", { text });
        if (pendingRef.current) cancelPending();
        else {
          setBubble("Okay, never mind.");
          setTimeout(() => setBubble((b) => (b === "Okay, never mind." ? null : b)), 1800);
        }
        return;
      }

      // ---- "What?", "wow", "look at that" said to someone else in the follow window: not for Milo (Dec 2: a stray
      // "What?" was glued onto a finished search and ran it again).
      if (!addressed && !pushToTalk && !pendingRef.current && !radarViewRef.current && lastRun.current && Date.now() - lastRun.current.at < 15000 && isReaction(text)) {
        bb("ignored_reaction", { text });
        return;
      }
      // ---- You kept talking right after a research question started: add it to the question.
      const R = researchStart.current;
      if (!pendingRef.current && !addressed && R && Date.now() - R.at < 15000 && !isBareGo(text) &&
          !/^(close|stop|cancel|done|thanks|thank you|never ?mind|full ?screen|half|smaller|bigger|expand|shrink|make it|move|go to the|get out|open|launch)\b/i.test(text.trim())) {
        const q = `${R.q.replace(/[?.!\s]+$/, "")}. ${stripGo(text)}`;
        bb("merged_into_research", { was: R.q, now: q });
        setHeard(q);
        startResearchRef.current(q, true, true);
        return;
      }

      // ---- You kept talking right after a command started: it was one long command. Stop, merge, restart.
      const LR = lastRun.current;
      if (!pendingRef.current && !addressed && LR && Date.now() - LR.at < 15000) {
        const tt = text.trim().toLowerCase().replace(/[.!?]+$/, "");
        const isStop = /^(stop|cancel|never ?mind|forget it|wait|hold on|pause)\b/.test(tt) && tt.split(/\s+/).length <= 4;
        const connects = /^(and|then|also|plus|after that|so|but|with|to|in|on|about|that|which|where|make|write|type|put|have it|and then)\b/.test(tt);
        // A complete command on its own ("later", "close the plan", "save this to English", "what's next") is never glued onto the last one.
        const standalone =
          !connects &&
          (!!fastDecide(tt, { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: !!lessonRef.current, hasLastAnswer: false }) ||
            !!lectureCommand(tt) || // "class is over" is never the end of the last sentence
            ["undo", "activity", "feedback", "paper", "talk_speed"].includes(parse(tt, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind) ||
            !!parseHomework(tt) ||
            !!parseRadar(tt, !!radarViewRef.current) ||
            (!!gpRef.current && !!parsePlanVoice(tt, !!lessonRef.current)) ||
            /^(save|put|move|file|keep) (this|it|that)\b.*\b(to|in|into|under)\b/.test(tt) ||
            /^(close|hide|later|not now|show me|open|switch to|go to|what'?s|how|why|who|when|where|can you|could you)\b/.test(tt));
        // (W2 round 11: a trusted line never merges into an untrusted one: it goes on alone with its own trust)
        if (!isStop && !standalone && !isBareGo(tt) && (connects || soundsUnfinished(LR.text) || Date.now() - LR.at < 5000) && LR.sure) {
          // (W2 round 12: while he waits, the same as for joining: an answer goes on alone, other no-name lines get his line)
          if (waitHold && !answersHim(text)) return waitRoad();
          if (!waitHold) {
            lastRun.current = null;
            bb("merged_into_last_command", { was: LR.text, added: text, msSinceStart: Date.now() - LR.at, stoppedTask: workingRef.current });
            if (workingRef.current) {
              quietStop.current = true;
              window.milo.stopTask();
            }
            runId.current++; // cancels a lesson/look that was starting
            setBusy(false);
            hush();
            setPendingCmd(`${LR.text.replace(/[.!?]+$/, "")} ${stripGo(text)}`.trim(), stripGo(text) !== text.trim(), trusted && LR.sure); // (sure only if both lines were)
            return;
          }
        }
      }

      // ---- A command is waiting on the "Got it" card: go / cancel / keep adding.
      const P = pendingRef.current;
      // (W2 round 12: while he waits, his answer skips the card and is graded below; a line with no name leaves the
      // card as it is and gets his "say Milo" line)
      const answer = answersHim(text);
      if (P && waitHold && !answer) return waitRoad();
      if (P && !answer) {
        // (W2 round 14: while he waits, a card that is not sure takes its go only from a go word or a click: a bare
        // yes / ok / sure approves nothing and is never added to the card)
        if (waitingNow && !P.sure && BARE_OK.test(text.trim())) {
          bb("card_needs_go_word", {});
          turnTrusted.current = false; // (nothing runs from this line)
          setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
          void say(CARD_GO_HOW).then(() => setBubble((b) => (b === CARD_GO_HOW ? null : b))); // (said, not only shown: W2 round 15)
          return;
        }
        if (isBareGo(text) || CARD_GO.test(text.trim())) {
          // a card that came in the go-ahead window takes its "go" only from a line surely the student's
          if (!mayConfirm(P, { heardWake, pushToTalk })) {
            bb("card_needs_ok", {});
            setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
            void say(CARD_GO_HOW).then(() => setBubble((b) => (b === CARD_GO_HOW ? null : b))); // (said, not only shown: W2 round 16)
            return;
          }
          confirmPending(trusted, shownCard);
          return;
        }
        // "No, I meant open the Dictionary app": a correction. Replace the command instead of cancelling it.
        const corr = text.trim().match(/^(?:no+|nope|not that|wait|actually)[,.!]?\s+(?:milo[,.]?\s+)?(?:i (?:meant|mean|said|want(?:ed)?(?: you)? to)|make (?:it|that))?[,.]?\s*(.+)$/i);
        if (corr && corr[1].replace(/[^a-z0-9 ]+/gi, " ").trim().split(/\s+/).length >= 2) {
          bb("card_corrected", { was: P.text, now: corr[1] });
          lastTry.current = { text: P.text, at: Date.now() }; // so the rephrase counts as a retry
          setPendingCmd(stripGo(corr[1]), stripGo(corr[1]) !== corr[1].trim(), trusted);
          return;
        }
        if (/^(cancel|no|nope|never ?mind|forget it|scratch that|stop)\b/i.test(text.trim())) {
          cancelPending();
          return;
        }
        const added = stripGo(text);
        bb("card_added", { was: P.text, added });
        setPendingCmd(`${P.text} ${added}`.trim(), added !== text.trim(), !!P.sure && trusted); // ended with "go" -> run now (sure only if both lines were)
        return;
      }

      followUntil.current = 0;
      if (opening.current.answers(text, Date.now())) return void routeRef.current(text); // "do it" / "teach me" answers his "teach it, or do it?"
      // A bare "go" with nothing waiting: redo the last command if it was recent.
      if (isBareGo(text)) {
        if (waitHold) return waitRoad(); // (while he waits, a "go" with no name redoes nothing: W2 round 12)
        if (waitingNow) {
          // (W2 round 14: while he waits, his own bare go with no card replays nothing either: he asks for the answer)
          bb("wait_go_no_card", {});
          turnTrusted.current = false; // (nothing runs from this line)
          setMood((m) => (m === "thinking" || m === "listening" ? "idle" : m));
          void say(WAIT_GO_NO_CARD).then(() => setBubble((b) => (b === WAIT_GO_NO_CARD ? null : b)));
          return;
        }
        if (lastCommand.current && lastCommandSure.current && Date.now() - lastCommandAt.current < 60000) {
          // (the replay keeps the command's own sure: a "Milo, go" never makes a room line sure. W2 round 10)
          if (goAhead) return void setPendingCmd(lastCommand.current, false, trusted && lastCommandSure.current); // (through the card: it may need the student's OK)
          turnTrusted.current = trusted && lastCommandSure.current;
          routeRef.current(lastCommand.current);
        } else if (lastCommand.current && Date.now() - lastCommandAt.current < 60000 && parse(lastCommand.current, { inLesson: false, awaitingAnswer: false }).kind === "sweep") {
          // (an untrusted stored whole-sheet line: refused again by the local parser alone, its words go nowhere. W2 round 3)
          turnTrusted.current = false;
          void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));
        } else {
          setBubble("Tell me what to do first, then say go.");
          setTimeout(() => setBubble(null), 3000);
          listen();
        }
        return;
      }

      // Quick, reversible things happen right away (answers, yes/no, stop, notebook controls).
      const inLesson = !!lessonRef.current;
      const awaitingAnswer = inLesson && awaitingRef.current.on;
      const intent = parse(stripGo(text), { inLesson, awaitingAnswer, pendingAsk: openAsk(), ...answerCtx(awaitingAnswer), trusted });
      const kind = intent.kind;
      // (with a lesson open, "goto" and "mode" are only a keyword guess: the lesson decider reads the line. exact.ts)
      const instant = ["answer", "yes", "no", "hush", "close", "show", "copy", "practice", "skip", "repeat", "talk_speed", ...(inLesson ? ["resume"] : ["mode", "goto"]), "fill"].includes(kind) || !!lessonSays(stripGo(text));
      // (W2 round 14: while he waits, a line with no name that is not his answer never reaches the router, the
      // lesson chat road or a quick command: it gets what the lesson decider gives it on this Mac, or his "say Milo" line)
      // (W2 round 16: but a line that is WHOLLY "repeat that" / "slow down", with no name, still works while he waits:
      // done right here on this Mac, never through routeRef (whose side roads would take room chat that only has a
      // repeat word in it, "email my professor one more time"). Any other such line goes on to the wait road below)
      if (waitHold && !answersHim(text)) {
        const t = stripGo(text);
        if (intent.kind === "talk_speed" && talkSpeedAsked(t) === intent.dir) {
          setBubble(null);
          void setTalkSpeed(intent.dir).then((line) => afterSpeedChange(line));
          return;
        }
        if (kind === "repeat" && wholeRepeat(t)) {
          setBubble(null);
          // (W2 round 17: with a multi-part plan it replays the part, the same as "Milo, repeat that")
          if (partCtl.current?.multi) return void partCtl.current.nav({ kind: "repeat" });
          if (lastSaid.current) void say(lastSaid.current).then(() => setBubble(null));
          return;
        }
      }
      if (waitHold && !answersHim(text)) return waitRoad();
      if (forced || (instant && !(goAhead && kind === "fill"))) {
        const t = stripGo(text);
        // (a no-name room line graded as his lesson answer is never kept: a typed "continue" must not replay it)
        if (!(waitingNow && !trusted && answersHim(text))) {
          lastCommand.current = t;
          lastCommandAt.current = Date.now();
          lastCommandSure.current = trusted;
        }
        setHeard(t);
        setBubble(null);
        // (W2 round 17: an untrusted line that is his answer while he waits carries that decision with it, keyed to
        // this exact string: routeRef takes it at once, and routeNow only grades it)
        waitAnswerLine.current = waitingNow && !trusted && answersHim(text) ? t : null;
        routeRef.current(t);
        waitAnswerLine.current = null;
        return;
      }

      // Everything else goes on the "Got it" card first, except a few that can only mean one thing:
      // "what can you do", "open sketch", "hold this", "flag that". Those happen the moment you finish.
      const cleaned = stripGo(text);
      const sure = fastDecide(cleaned, { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: false, hasLastAnswer: false });
      const planWords = !!gpRef.current && !!parsePlanVoice(cleaned, !!lessonRef.current);
      // (and the instant local routes about Milo himself: "move to the top left" just goes)
      const loc = localRoute(cleaned, routeCtxRef.current() as Parameters<typeof localRoute>[1]);
      // A lesson is open and this is about it (a question, a part, a way of helping): no card, no countdown. The
      // decider reads it now. (Dec 7 and 8, Jake: a question during a lesson sat on a card for 4 s first.)
      if (!goAhead && inLesson && ["chat", "goto", "mode", "look"].includes(kind)) {
        bb("card_skipped", { do: "lesson", guess: kind });
        return runPending(cleaned, trusted);
      }
      if (!goAhead && ((answerUntil.current && Date.now() < answerUntil.current && parseAnswer(cleaned)) || (sure && ["kit_menu", "open_kit", "hold", "flag"].includes(sure.do)) || parseHomework(cleaned) || planWords || parseRadar(cleaned, !!radarViewRef.current) || !!loc?.skipCard)) {
        bb("card_skipped", { text: cleaned, do: sure?.do ?? (planWords ? "plan_voice" : parseRadar(cleaned, !!radarViewRef.current) ? "radar" : loc?.skipCard ? `local_${loc.kind}` : "homework") });
        return runPending(cleaned, trusted);
      }
      if (waitHold) return waitRoad(); // (while he waits, no card from a line with no name: W2 round 12)
      setPendingCmd(cleaned, cleaned !== text.trim(), trusted);
    };
    heardRef.current = (t: string, ptt: boolean) => void handle(new ArrayBuffer(0), ptt, false, t, false, false, pendingRef.current?.text ?? ""); // (handed in whole: the card it saw is the card now)
    return () => {
      offFlux();
      e.setMode("off");
    };
  }, [say, listen]);

  // ---- "Got it" card --------------------------------------------------------------
  // (how long it waits: src/renderer/listenFlow.ts autoGoMs: 1 s for a clear, harmless request, 4 s with a
  // countdown for anything that changes, fills in or sends something)
  // ---- Frustration detector: you rephrased because the last try didn't work. Try a different way, and flag it.
  const lastTry = useRef<{ text: string; at: number } | null>(null);
  const retryHint = useRef<{ was: string; at: number } | null>(null);
  const STOP = new Set(["the", "a", "an", "my", "i", "you", "to", "it", "that", "this", "milo", "please", "can", "could", "would", "want", "like", "um", "uh", "and", "of", "on", "in", "is", "me", "just"]);
  const words = (t: string) => new Set(t.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
  const isFrustrated = (text: string): boolean => {
    const L = lastTry.current;
    if (!L || Date.now() - L.at > 45000) return false;
    const t = text.toLowerCase();
    if (/^(no+|nope|not that|that'?s not|wrong|what i meant)\b|\bi (meant|said|asked)\b|\b(didn'?t|did not|doesn'?t) (work|do (it|anything)|close|open)\b|\bstill (open|there|on my screen|not)\b|\b(try|do (it|that)) again\b|\bthe (whole|entire) (thing|app|application)\b/.test(t)) return true;
    const a = words(L.text);
    const b = words(text);
    if (a.size < 2 || b.size < 2) return false;
    let both = 0;
    a.forEach((w) => b.has(w) && both++);
    return both / Math.min(a.size, b.size) >= 0.6; // mostly the same words again
  };
  /** The request's work begins: if 1.5 s pass with nothing said or shown, one short line matched to what he's doing. */
  const startProgress = (text: string) => {
    progress.current.start(() => {
      const known = routeKnown.current.get(text.trim().toLowerCase()) as (MiloRoute & { app?: string }) | undefined;
      const guess = parse(stripFiller(text), { inLesson: !!lessonRef.current, awaitingAnswer: false, pendingAsk: false }).kind;
      return progressText(known && !known.failed ? known.kind : guess, { text, app: known?.app });
    });
  };
  progressSay.current = (line: string) => {
    sw.mark("progress_line", { line: line.toLowerCase().replace(/\d+/g, "n").replace(/[^a-z]+/g, "_").slice(0, 40) });
    bb("progress_line", { line });
    void say(line, { progress: true, aside: true });
  };
  /** Run the card's line. `sure` = that line's own trust, kept from when it was heard (W2 round 9): put back before it
   *  routes or opens a window, so a line heard since (the room, or "Milo, ...") never lends it its trust. */
  const runPending = (text: string, sure?: boolean) => {
    if (sure !== undefined) turnTrusted.current = sure; // (no sure: called in the line's own turn, which set it)
    // the line's own trust, kept with lastRun and lastCommand for a later merge or replay (W2 round 10). With no sure
    // passed, setPendingCmd handed it over in runNowSure; anything else is false, never true by default.
    const own = sure ?? runNowSure.current;
    runNowSure.current = false;
    if (isFrustrated(text)) {
      bb("frustration", { was: lastTry.current?.text, now: text, secondsLater: Math.round((Date.now() - (lastTry.current?.at ?? Date.now())) / 1000) });
      retryHint.current = { was: lastTry.current!.text, at: Date.now() };
      setBubble("My bad, trying another way…");
    }
    lastTry.current = { text, at: Date.now() };
    bb("card_run", { text, waitedMs: pendingRef.current ? Date.now() - (pendingRef.current.first ?? pendingRef.current.started) : 0 });
    stopRun.current++; // a new request: the last answer still being written is dropped
    startProgress(text);
    pendingRef.current = null;
    setPending(null);
    armFollow(8000); // if you keep talking, the rest still counts (no "Milo" needed)
    lastCommand.current = text;
    lastCommandAt.current = Date.now();
    lastCommandSure.current = own;
    lastRun.current = { text, at: Date.now(), sure: own };
    setHeard(text);
    setBubble(null);
    routeRef.current(text);
  };
  function setPendingCmd(text: string, goNow: boolean, sure: boolean) {
    if (!text) return;
    turnTrusted.current = runNowSure.current = sure; // (the line's own trust: the card keeps it)
    // From the go-ahead window (or added to a card that was): runs on its own only if the router says harmless.
    const needsOk = goAheadTurn.current || (!!pendingRef.current?.needsOk && !sure);
    if (goNow && !needsOk && !soundsUnfinished(text)) return runPending(text);
    // Smart ears judged you finished; only a dangling word ("…and", "…then", "Um,") holds the card.
    const unfinished = smartTurn.current ? /(?:\b(and|and then|then|to|the|a|an|my|or|with|for|of|um+|uh+|uhm|er|like|so)[.,!?]*|,)$/i.test(text.trim()) : soundsUnfinished(text);
    if (!unfinished) getRoute(text); // think about it now, so it's ready when the card runs
    bb("card_shown", { text, unfinished, goNow });
    pendingRef.current = { text, started: Date.now(), unfinished, smart: smartTurn.current, needsOk };
    setPending({ text, progress: 0, unfinished });
    setHeard(null);
    setBubble(null);
    setMood(unfinished ? "listening" : "thinking"); // you stopped: he's on it (still listening only for the rest of a sentence)
    armFollow(10000); // no need to say "Milo" again while the card is up (only after a line surely for Milo)
    pendingRef.current.sure = sure; // (the card's runs, its Go and its countdown, pass this sure: W2 round 9)
    runNowSure.current = false; // (only the run-now road reads runNowSure: the card keeps its own sure, W2 round 11)
    if (!unfinished) startEarly(text); // the screenshot (or a quick answer) while the card counts down
    if (ears.current?.mode === "off") listen();
  }
  /** While the card counts down: take the screenshot if the request will need it, and start a quick question's
   *  answer if it is surely one (both are only used if the request turns out to be that; nothing else changes). */
  function startEarly(text: string) {
    const ctx = routeCtxRef.current() as Parameters<typeof localRoute>[1];
    const open = !!(ctx?.kitOpen || ctx?.researchOpen || ctx?.quizOpen || ctx?.toolOpen || ctx?.lockinOn || lessonRef.current);
    const loc = localRoute(text, ctx);
    // (the early picture too, though it never leaves the Mac: the screen is looked at only when the student asked)
    // the do-mode locate call sends the screen to the cloud: only for a line surely the student's, never before they
    // OK a card that needs it (a go-ahead line could be anyone near the mic). Otherwise it runs when the card does.
    const lookOk = earlyLookOk({ trusted: turnTrusted.current, needsOk: !!pendingRef.current?.needsOk });
    if (loc?.kind === "look" && loc.mode === "do") {
      // "do number 5 for me": the card keeps its long pause (a misheard "do" would show answers). Meanwhile only
      // the picture and the small locate call run; nothing shows until the card ends, and cancel throws both away.
      if (!lookOk) return void bb("look_early_held", {});
      void window.milo.lookPrepare?.(stripFiller(text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"'))).catch(() => {});
    } else if (lookOk && likelyScreen(text, ctx)) void window.milo.precapture?.().catch(() => {});
    else if (!open && turnTrusted.current && !localRoute(text, ctx)) {
      const said = stripFiller(text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"'));
      const kind = parse(said, { inLesson: false, awaitingAnswer: false, pendingAsk: openAsk() }).kind;
      if (kind === "chat" && QUICK_Q.test(said.trim()) && !isFinishPaper(said)) {
        const history = chatHistory(said, messagesRef.current);
        earlyChat.current = { key: said, history: talkKey(history), s: startChatStream(history, false), at: Date.now() };
        bb("chat_early", {});
      }
    }
  }
  /** Go on the card (a click, or "go"). It runs with the sure the card kept from its own line; a click or a "Milo,
   *  go" (okSure) is the student's own OK on top of it, and only for `shown`, the text the card showed (W2 round 10).
   *  If the card changed since then, the OK approves nothing: the card stays up with its new text. */
  function confirmPending(okSure = false, shown?: string) {
    const P = pendingRef.current;
    if (!P) return;
    if (P.text !== shown) {
      bb("card_changed_before_ok", {});
      void say(CARD_CHANGED).then(() => setBubble((b) => (b === CARD_CHANGED ? null : b)));
      return;
    }
    runPending(P.text, !!P.sure || (okSure && P.text === shown));
  }
  function cancelPending() {
    bb("card_cancel", { text: pendingRef.current?.text });
    // nothing started for the card survives it: the early answer, the do-mode picture and locate call
    if (earlyChat.current) dropEarlyChat(earlyChat.current, "cancelled");
    closeTalk("cancelled"); // the mic they opened for it goes off too (Dec 26: it stayed open 107 s)
    earlyChat.current = null;
    window.milo.lookPrepareDrop?.();
    pendingRef.current = null;
    setPending(null);
    setHearingDots(false);
    followUntil.current = 0;
    setMood("idle");
    setBubble("Okay, cancelled.");
    setTimeout(() => setBubble((b) => (b === "Okay, cancelled." ? null : b)), 1800);
  }
  // Countdown: pauses while you're talking; an unfinished sentence gets a longer beat, then runs too.
  useEffect(() => {
    const t = window.setInterval(() => {
      const P = pendingRef.current;
      if (!P) return;
      const stillTalking = !testDeaf.current && (earStateRef.current === "hearing" || earStateRef.current === "thinking" || levelRef.current > 0.3);
      // Hold while you're still talking, but not forever: a TV or people nearby must never stall your command.
      // (Smart ears already decided you finished; this only covers a real pause.)
      const st = cardStep(P, { now: Date.now(), stillTalking, route: routeKnown.current.get(P.text.trim().toLowerCase()) });
      if (st.do === "cancel") cancelPending(); // gave up waiting for the rest
      else if (st.do === "run") runPending(P.text, !!P.sure);
      else if (st.do === "confirm") {
        // waits for the student's OK: a click, or "Milo, go" (the ref too, so a bare "go" from the room can't run it)
        P.needsOk = true;
        setPending((p) => (p && !p.needsOk ? { ...p, progress: 0, secondsLeft: undefined, needsOk: true } : p));
      }
      else if (st.do !== "wait") setPending((p) => (p ? { ...p, progress: st.progress, secondsLeft: st.slow ? st.secondsLeft : undefined } : p));
    }, 80);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The mic the student opened for one request (push-to-talk) goes off. Hands-free comes back by itself if it was on. */
  function closeTalk(why: string): boolean {
    if (ears.current?.mode !== "once") return false;
    bb("talk_closed", { why });
    micStopped.current = true;
    window.clearTimeout(answerTimer.current);
    answerUntil.current = 0;
    setAnswering(false);
    setLive(null);
    setHearingDots(false);
    setMood((m) => (m === "listening" ? "idle" : m));
    void ears.current.setMode("off").catch(() => {});
    return true;
  }
  const talk = useCallback(() => {
    unasked.current = false;
    const e = ears.current!;
    typedAsk.current = micStopped.current = false;
    e.timeUp = false;
    lastAsked.current = Date.now();
    // Pressed again while listening: send what you said right now (push-to-talk in loud rooms).
    if (e.mode === "once") {
      e.claim(); // (the student pressed it: a mic Milo reopened is theirs now, so this line is push-to-talk. W2 round 9)
      e.flush();
      return;
    }
    if (speaking) {
      interrupted.current = true;
      cutRef.current = { line: lastSaid.current, at: Date.now() };
    }
    hush();
    setHeard(null);
    setBubble("I'm listening… (pause or say \"go\" to send)");
    setMood("listening");
    // (the student's press claims the mic for this line: Milo's own reopen after the line it cut off never takes it
    // back. W2 round 10)
    void listen(true).then(() => e.claim());
  }, [listen]);

  // "Hey Milo" is OFF until the student turns it on (then remembered). (micPolicy.ts)
  useEffect(() => {
    let wanted = false;
    try {
      if (migrateHandsFree(localStorage)) bb("hands_free_reset", {}); // once: everyone starts with hands-free off
      wanted = handsFreeWanted(localStorage.getItem("milo.handsFree"));
    } catch {
      /* ignore */
    }
    if (!wanted) return;
    (async () => {
      if ((await window.milo.pause.get().catch(() => null))?.on) return; // paused: stay deaf until turned back on
      if (!(await window.milo.micAccess())) return;
      try {
        await ears.current!.setMode("always");
        setHandsFree(true);
      } catch {
        /* mic unavailable */
      }
    })();
  }, []);

  // Pause Milo (from Home base): stop listening and recording right away; listen again when resumed.
  useEffect(
    () =>
      window.milo.pause.onChange((p) => {
        if (p.on) {
          micStopped.current = true;
          void ears.current?.setMode("off").catch(() => {});
          setHandsFree(false);
          if (recRef.current) void stopLecture();
          window.milo.stopTask();
          stopLoadingRef.current();
          setBubble(null);
        } else {
          let wanted = false;
          try {
            wanted = handsFreeWanted(localStorage.getItem("milo.handsFree"));
          } catch {
            /* ignore */
          }
          if (!wanted) return;
          void (async () => {
            if (!(await window.milo.micAccess())) return;
            try {
              await ears.current!.setMode("always");
              setHandsFree(true);
            } catch {
              /* mic unavailable */
            }
          })();
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const toggleHandsFree = async () => setHandsFreeOn(!handsFree);
  /** Hands-free on or off (the settings switch, "stop listening", ⌘⇧0, the menu bar, the mic pill). */
  const setHandsFreeOn = async (on: boolean) => {
    try {
      localStorage.setItem("milo.handsFree", on ? "on" : "off");
    } catch {
      /* ignore */
    }
    if (on && !(await window.milo.micAccess())) {
      say("I need microphone access first. Turn on Terminal under Privacy and Security, Microphone.");
      return;
    }
    setHandsFree(on);
    restoreHandsFree.current = false;
    if (on) lastAddressedAt.current = Date.now();
    await ears.current!.setMode(on ? "always" : "off");
    if (on) say('Hands-free is on. Just say "Hey Milo" and tell me what you need.').then(() => setBubble(null));
  };
  /** The student turned the mic off on purpose (⌘⇧0, the "Mic on · Stop" pill, "stop listening", "Milo, mute"):
   *  the new look shows the Eclipse until the mic is on again. Hands-free simply being off is not this. */
  const mutedRef = useRef(false);
  /** Every way to turn the mic off ends here: hands-free, push-to-talk and a lecture recording all stop at once. */
  const micOff = async (why: string) => {
    bb("mic_off", { why });
    micStopped.current = true; // he doesn't open it again by himself
    mutedRef.current = true;
    hush();
    restoreHandsFree.current = false;
    try {
      localStorage.setItem("milo.handsFree", "off");
    } catch {
      /* ignore */
    }
    setHandsFree(false);
    await ears.current?.setMode("off").catch(() => {});
    if (recRef.current) await stopLecture();
    const msg = "Okay, I stopped listening. My mic is off.";
    setBubble(msg);
    setTimeout(() => setBubble((b) => (b === msg ? null : b)), 3000);
  };
  const micLiveNow = () => handsFree || (!!ears.current && ears.current.mode !== "off") || !!recRef.current;
  /** "Milo, quit" / "stop listening" / "listen again": the words that always work. */
  const controlRef = useRef<(c: Control, spoken: boolean) => void>(() => {});
  controlRef.current = (c, spoken) => {
    bb("control", { control: c, spoken });
    radarAskRef.current?.moved(); // "stop", "mute", "quit": a "what's due" still waiting on D2L ends quietly
    radarAskRef.current = null;
    if (c === "quit") {
      setBubble("Bye! Quitting now.");
      window.milo.quit();
      return;
    }
    if (c === "mic_off") return void micOff(spoken ? "voice" : "typed");
    void setHandsFreeOn(true);
  };
  // ⌘⇧0 (push-to-mute) and the menu bar: mic off when it's on, hands-free back on when it's off.
  const micToggleRef = useRef(() => {});
  micToggleRef.current = () => void (micLiveNow() ? micOff("key") : setHandsFreeOn(true));
  useEffect(() => window.milo.onMicToggle(() => micToggleRef.current()), []);
  // ---- the new look (src/renderer/newmilo): with it off, none of this does anything ----
  // Paused in Home base shows him asleep: only asked for and followed while the new look is on.
  const [newLookPaused, setNewLookPaused] = useState(false);
  useEffect(() => {
    if (!newLook) return;
    let alive = true;
    void window.milo.pause
      .get()
      .then((p) => alive && setNewLookPaused(!!p?.on))
      .catch(() => {});
    const off = window.milo.pause.onChange((p) => setNewLookPaused(!!p.on));
    return () => {
      alive = false;
      off();
    };
  }, [newLook]);
  // Milo's voice level is tapped only for the new look
  useEffect(() => tts.setLevelTap(newLook), [newLook]);
  // a mute ends when the mic is live again; turning the new look on never opens on a stale Eclipse
  const micLiveForLook = micLiveNow();
  useEffect(() => {
    if (!micLiveForLook) return;
    mutedRef.current = false;
    setNewMiloLive({ muted: false });
  }, [micLiveForLook]);
  useEffect(() => {
    if (!newLook) return;
    mutedRef.current = false;
    setNewMiloLive({ muted: false });
  }, [newLook]);
  // The new look reads the real signals every frame (src/renderer/newmilo/live.ts): no extra renders.
  if (newLook) {
    const st = stitchCount(job?.steps);
    setNewMiloLive({ awaitingNow: awaitingNow.current, followingNow: followingNow.current, mood, speaking, working, job: job?.status ?? null, micLive: micLiveForLook, muted: mutedRef.current, paused: newLookPaused, micLevel: level, speechLevel: tts.speechLevel, stepsDone: st.done, stepsTotal: st.total, origin: pos });
  }
  // Milo is quitting: close the mic right now (a lecture hands over its last piece first).
  useEffect(
    () =>
      window.milo.onShutdown(async () => {
        const rec = recRef.current;
        recRef.current = null;
        await Promise.all([ears.current?.setMode("off").catch(() => {}), rec?.stop().catch(() => {})]);
      }),
    []
  );
  // ⌘Q quits from any of Milo's windows (also when the Mac's own menu shortcut doesn't reach him).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "q") {
        ev.preventDefault();
        bb("control", { control: "quit", spoken: false, key: true });
        window.milo.quit();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // The menu bar knows when the mic is on.
  const micLive = handsFree || earState !== "off" || !!lecture;
  // Home base shows it too, with its own Stop: his light sits by the corner of the screen, easy to miss from there
  const micAs = !micLive ? "" : earState !== "off" && ears.current?.mode === "once" ? "talk" : lecture ? "class" : "handsfree";
  useEffect(() => {
    if (newBase) window.milo.home.echo("mic", { as: micAs });
  }, [micAs, newBase, homeSays.open]);
  useEffect(() => window.milo.micLive(micLive), [micLive]);
  // Hands-free with nobody saying "Milo" for a while (a class, a long study session): it turns itself off.
  useEffect(() => {
    const t = setInterval(() => {
      const mode = ears.current?.mode ?? "off";
      if (!shouldAutoPause({ handsFree, mode, lastAddressedAt: lastAddressedAt.current, now: Date.now() })) return;
      bb("hands_free_auto_off", { minutes: Math.round(HANDS_FREE_IDLE_MS / 60000) });
      setHandsFree(false);
      void ears.current?.setMode("off");
      const msg = `Nobody said "Milo" for ${Math.round(HANDS_FREE_IDLE_MS / 60000)} minutes, so I stopped listening. Turn hands-free back on in my settings.`;
      setBubble(msg);
      setTimeout(() => setBubble((b) => (b === msg ? null : b)), 10000);
    }, 30_000);
    return () => clearInterval(t);
  }, [handsFree]);
  // Older versions saved audio clips by default (they could hold other people talking). Offer once to delete them;
  // nothing is deleted without the student's click.
  useEffect(() => {
    try {
      if (localStorage.getItem("milo.clipsOffer") === "done") return;
    } catch {
      return;
    }
    void window.milo
      .clipsInfo()
      .then((r) => r.count + (r.logs ?? 0) > 0 && setClipsOffer(r.count + (r.logs ?? 0)))
      .catch(() => {});
  }, []);
  const clipsDone = async (del: boolean) => {
    try {
      localStorage.setItem("milo.clipsOffer", "done");
    } catch {
      /* ignore */
    }
    setClipsOffer(0);
    if (!del) return;
    const n = await window.milo.clipsDelete().catch(() => 0);
    const msg = n ? `Deleted ${n} old file${n === 1 ? "" : "s"}.` : "There was nothing left to delete.";
    setBubble(msg);
    setTimeout(() => setBubble((b) => (b === msg ? null : b)), 3000);
  };

  // ---- chat panel -------------------------------------------------------------
  const chatTuckRef = useRef<string | null>(null); // set at layout: what to say if the chat has no room right now
  const openChat = useCallback(() => {
    setChatOpen(true);
    setMessages((m) => (m.length ? m : [{ role: "assistant", content: "Hey! I'm Milo. Stuck on something? Hit Look at my screen, or just ask." }]));
    // a panel leaves the chat no room (small screen): say so instead of opening a chat nobody can see
    const tucked = chatTuckRef.current;
    if (tucked) return void say(tucked).then(() => setBubble(null));
    setMood("happy");
    hover(true);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [hover, say]);

  // ---- "which part of the screen": named-thing outline, "Which one?" buttons, the picker shortcut ----
  useEffect(() => window.milo.onAreaFlash((a) => setAreaFlash({ ...a, id: Date.now() })), []);
  useEffect(() => window.milo.onPickArea(() => setPicking({})), []);
  useEffect(
    () =>
      window.milo.onTargetAsk((a) => {
        targetOpts.current = a.options;
        setMood("idle");
        setBubble(null);
        setChatOpen(false);
        setOffer({
          seen: a.question,
          options: [...a.options.map((o, i) => ({ label: o.label, say: `__area:${i}:${a.redo}` })), { label: "Pick an area", say: `__pick:${a.redo}` }],
        });
        void say(`${a.question} ${a.options.map((o) => o.label).join(", or ")}?`).then(() => setBubble(null));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  useEffect(() => {
    if (!areaFlash) return;
    const t = window.setTimeout(() => setAreaFlash(null), 1900);
    return () => window.clearTimeout(t);
  }, [areaFlash]);
  const areaPicked = (b: MiloRect) => {
    const then = picking?.then, solve = picking?.solve;
    snapTurn.current = picking?.fromHome && snapFor.current ? { ...snapFor.current, at: Date.now() } : null;
    snapFor.current = null;
    setPicking(null);
    hover(false);
    areaOn.current = true;
    void window.milo.areaSet(b).then(() => {
      setAreaFlash({ box: b, id: Date.now() });
      if (then) return routeRef.current(then, false);
      if (solve) return void look("do", SNAP_ASK, null, false, { snap: true });
      // no request yet: ask what to do with it
      setOffer({
        seen: "Got it. What should I do here?",
        options: [
          { label: "Help with this", say: "handle this" },
          { label: "Check it", say: "check my work" },
          { label: "Teach me", say: "teach me this" },
          { label: "Do it", say: "do this for me" },
        ],
      });
    });
  };

  const closeChat = () => {
    setChatOpen(false);
    setMood("idle");
    hover(false);
  };

  // (new Home base: the shortcut opens the same small card as a click on him)
  useEffect(() => window.milo.onSummon(() => (lesson ? undefined : newBase ? (setOffer(null), setChatOpen(false), setMenu(true)) : openChat())), [openChat, lesson, newBase]);
  useEffect(() => window.milo.onTeachScreen(() => ((unasked.current = false), look(mode, ""))), [look, mode]);
  useEffect(() => {
    // (a press on anything of his here is asking: a card's button, a lesson, his menu)
    const on = (e: Event) => void ((e.target as Element | null)?.closest?.("button, [role=button], input, textarea, .milo-wrap") && (unasked.current = false));
    window.addEventListener("pointerdown", on, true);
    return () => window.removeEventListener("pointerdown", on, true);
  }, []);
  useEffect(() => window.milo.onTalk(() => talk()), [talk]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, busy]);

  // Right Arrow = next part, Left Arrow = back, while a lesson with parts is up (same moves as the voice controls)
  useEffect(() => {
    if (!lesson) return; // no lesson: no listener (the returned function takes it off when the lesson closes)
    return bindArrowKeys(window, () => partCtl.current, (nav) => partCtl.current?.nav(nav, true));
  }, [lesson]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (picking) return; // (the box they are drawing takes it. A change here first would take its listener away mid-key)
      if (closeTalk("escape")) {
        if (pendingRef.current) cancelPending();
        if (!speaking && !lesson) return setBubble(null); // (still talking: Esc hushes him too, below)
      }
      if (speaking) {
        interrupted.current = true;
        hush();
        setBubble(null);
        return;
      }
      if (ringOpen) {
        setRingOpen(false);
        return;
      }
      if (kitApp) {
        kitRef.current?.close();
        return;
      }
      if (tool) {
        closeTool();
        return;
      }
      if (quiz) {
        closeQuiz();
        return;
      }
      if (brief || signIn) {
        setBrief(null);
        setSignIn(false);
        hover(false);
        return;
      }
      if (sweep) {
        if (sweep.status === "done" || sweep.status === "stopped" || sweep.status === "error") closeSweep();
        else stopSweep();
      } else if (researchQ) closeResearch();
      else if (lesson) closeLesson();
      else (stopLoadingRef.current(), setBubble(null)); // (nothing is open: what is on its way is dropped)
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson, closeLesson, researchQ, sweep, tool, quiz, brief, signIn, speaking, kitApp, ringOpen, picking]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setMessages((m) => [...m, { role: "user", content: text, at: Date.now() }]);

    routeRef.current(text, false);
  };

  // ---- self-test hooks (dev only) -------------------------------------------------
  // `npm run test:milo` drives Milo through these: the same path your voice takes after it becomes text.
  const testSnap = useRef<Record<string, unknown>>({});
  const bootId = useRef(Date.now());
  useEffect(() => {
    bb("app_boot", { boot: bootId.current }); // every time Milo's screen starts fresh (helps catch surprise reloads)
  }, []);
  testSnap.current = { job: job ? { status: job.status, steps: job.steps.length, done: job.steps.filter((x) => x.status === "done").length } : null, radar: radarView ? { mode: radarView.mode, rows: radarView.rows.length } : null, plan: gp ? { title: gp.plan.title, steps: gp.plan.steps.length, done: gp.done.length } : null, speaking, bubble, heard, pending: pending?.text ?? null, chatOpen, ringOpen, kitApp, lockOn, research: !!researchQ, tool: !!tool, quiz: !!quiz, notebook: !!box, mood, pos, name, activityOpen, feedback, working, lecture: !!lecture, inClass: inClassRef.current };
  useEffect(() => {
    if (!location.protocol.startsWith("http")) return; // dev server only, never in the packaged app
    (window as unknown as { __milo: unknown }).__milo = {
      ready: true,
      boot: bootId.current,
      state: () => testSnap.current,
      hear: (t: string, ptt = true) => heardRef.current?.(t, ptt),
      key: (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k })),
      move: (x: number, y: number) => setPos({ x, y }),
      chat: (on: boolean) => setChatOpen(on),
      setup: (on: boolean) => setSetup(on),
      plan: (p: GamePlan) => showPlan({ key: planKey(p), plan: p, done: [], at: Date.now() }),
      offer: (item: { title: string; course: string; due: string }) => offerStart(item),
      offerOpen: () => !!offerRef.current,
      offerFeed: () => offerFeed(portal),
      stopLecture: () => (recRef.current ? stopLecture() : null),
      radarSet: (items: ScanItem[]) => setRadar(mergeScan(mergeScan(emptyRadar(), [], Date.now()), items, Date.now())),
      radarCheck: () => checkAlerts(true),
      radarLoad: (json: string | null) => {
        setRadarView(null);
        try {
          const r = json ? JSON.parse(json) : null;
          setRadar(r && Array.isArray(r.items) ? r : emptyRadar());
        } catch {
          setRadar(emptyRadar());
        }
      },
      quietEars: () => {
        testDeaf.current = true;
        ears.current?.setMode("off");
        // switching the mic off mid-sound must not leave "you're still talking" behind
        earStateRef.current = "off";
        setEarState("off");
        levelRef.current = 0;
        setLevel(0);
        setLive(null);
      },
      reset: () => {
        hush();
        homeQuietUntil.current = 0;
        pendingRef.current = null;
        setPending(null);
        setBubble(null);
        setHeard(null);
        setRingOpen(false);
        setChatOpen(false);
        kitRef.current?.close();
        setResearchQ(null);
        followUntil.current = 0;
        lastRun.current = null;
        researchStart.current = null;
        lastTry.current = null; // each test starts fresh (not a "rephrase" of the last one)
      },
    };
  });

  // ---- layout -----------------------------------------------------------------
  const W = window.innerWidth;
  const H = window.innerHeight;
  const miloBox: Rect = { x: pos.x, y: pos.y, w: MILO_W, h: MILO_H };
  // Chat panel: above Milo if it fits, else below him, else beside him. Always fully on screen.
  const chatStyle = placeChat(W, H, miloBox, MARGIN);

  let nbStyle: React.CSSProperties = {};
  if (box) {
    const right = box.x + box.width + 28;
    const left = box.x - NB_W - 28;
    const nbLeft = right + NB_W < W - MARGIN ? right : left > MARGIN ? left : clamp(box.x, MARGIN, W - NB_W - MARGIN);
    const below = !(right + NB_W < W - MARGIN) && !(left > MARGIN);
    const nbTop = below ? clamp(box.y + box.height + 24, MARGIN, H - 300) : clamp(box.y - 30, MARGIN, H - 300);
    nbStyle = { left: nbLeft, top: nbTop, width: NB_W, maxHeight: H - nbTop - MARGIN };
  }

  // Research panel: next to Milo (compact), right half, or almost full screen.
  // Compact: beside Milo AND the open chat, never on either (Dec 2 2026: the paper review covered the chat and
  // Milo). With no room beside both, the chat steps aside (hidden, not closed) while the panel is up.
  const chatSpot = chatRect(chatStyle, W, H); // where the chat is (or would be, if it opened now)
  const chatBox = chatOpen ? chatSpot : null;
  const rpPrefer = (rpAnchor ?? pos).x > W / 2 ? "left" : "right"; // the side it opened on stays its side
  let rpStyle: React.CSSProperties = {};
  if (rpSize === "half") rpStyle = { right: 16, top: 16, width: Math.round(W / 2) - 24, height: H - 32 };
  else if (rpSize === "full") rpStyle = { left: 16, top: 16, width: W - 32, height: H - 32 };
  else rpStyle = panelStyleOf(placeSidePanel({ W, H, milo: miloBox, chat: chatBox, prefer: rpPrefer, margin: MARGIN }).rect);

  // The answers of a worksheet: a place that covers no question (runSweep), else the edge of the screen above Milo's own
  // corner. It stands still while he hops along the questions, and grows downward.
  const corner = home();
  const sweepAt = sweep?.card ?? cardPlaces(W, H, { x: corner.x, y: corner.y, width: MILO_W, height: MILO_H }, MARGIN)[0];
  const sweepStyle: React.CSSProperties = { left: sweepAt.x, top: sweepAt.y, width: sweepAt.width, maxHeight: sweepAt.height };

  // Game plan card: beside Milo; shrinks to a pill at the top while another panel or his notebook is up.
  const gpMini = !!box || !!lesson || !!kitApp || !!researchQ || !!tool || !!quiz || chatOpen || !!radarView;
  // (busy: a look is in flight. Dec 7, Jake picked an area and pressed Teach me; 15 s into the wait he was told a Final Exam was due.)
  radarBusy.current = busy || setup || speaking || lockOn || working || !!lesson || !!box || !!pending || !!quiz || !!radarView || !!tool || !!researchQ;
  const rdStyle: React.CSSProperties = (() => {
    const w = 384;
    const h = Math.min(H - 32, 150 + Math.max(1, radarView?.rows.length ?? 1) * 64);
    const top = clamp(pos.y + MILO_H - h, 16, H - h - 16);
    return pos.x > W / 2
      ? { left: clamp(pos.x - w - 14, 16, W - w - 16), top, width: w, maxHeight: H - 32 }
      : { left: clamp(pos.x + MILO_W + 14, 16, W - w - 16), top, width: w, maxHeight: H - 32 };
  })();
  const gpStyle: React.CSSProperties = (() => {
    if (gpMini) return { left: W / 2, top: 12, translate: "-50% 0" };
    const w = 372;
    const h = Math.min(H - 32, 190 + (gp?.plan.steps.length ?? 4) * 46);
    const top = clamp(pos.y + MILO_H - h, 16, H - h - 16);
    return pos.x > W / 2
      ? { left: clamp(pos.x - w - 14, 16, W - w - 16), top, width: w, maxHeight: H - 32 }
      : { left: clamp(pos.x + MILO_W + 14, 16, W - w - 16), top, width: w, maxHeight: H - 32 };
  })();

  // While Milo is using the computer, his own panels get out of the way (they come back when he's done).
  const panelStyle: React.CSSProperties = working ? { ...rpStyle, visibility: "hidden", pointerEvents: "none" } : rpStyle;
  // a side panel is on screen right now (paper and quiz stay up while he works; the rest step aside)
  const sidePanelUp = !!paper || !!quiz || (!working && !!(researchQ || tool || kitApp || edits || sources || discussion || classes || asking || assign));
  // no room for the chat beside it: the chat waits, hidden (its text kept), and comes back when the panel closes
  const chatMustTuck = chatWouldTuck({ W, H, milo: miloBox, chat: chatSpot, panelUp: sidePanelUp, size: rpSize, panel: rectOf(rpStyle, W, H, H), prefer: rpPrefer, margin: MARGIN });
  const chatTucked = chatOpen && chatMustTuck;
  chatTuckRef.current = chatTuckedLine(chatMustTuck, !!paper);

  // Speech bubble: never on top of Milo. Above him (growing upward) if there's room,
  // otherwise beside him on the side away from the notebook, otherwise below.
  const bubblePos = (text = short(bubble ?? heard ?? live ?? "…")): React.CSSProperties => {
    const maxW = 280;
    // His apps are fanned out around him: stack the bubble above the ring (or below it, near the top), centered.
    if (ringOpen) {
      const L = ringLayout({ x: pos.x + MILO_W / 2, y: pos.y + MILO_H / 2 }, W, H);
      return bubbleNearRing(L, { x: pos.x, y: pos.y, w: MILO_W, h: MILO_H }, W, H, text);
    }
    // A card is open beside him (radar, game plan, research, writing): the bubble goes where it hides none of it.
    const cards: Rect[] = [];
    const addCard = (st: React.CSSProperties, h: number) => {
      const r = rectOf(st, W, H, h);
      if (r) cards.push(r);
    };
    if (!working) {
      if (radarView) addCard(rdStyle, Math.min(H - 32, 150 + Math.max(1, radarView.rows.length) * 64));
      if (gp && !gpMini) addCard(gpStyle, Math.min(H - 32, 190 + (gp.plan.steps.length ?? 4) * 46));
      if (researchQ || paper || edits || sources || discussion || classes) addCard(rpStyle, H);
    }
    if (cards.length) return fitBubble({ x: pos.x, y: pos.y, w: MILO_W, h: MILO_H }, cards, text, W, H, MARGIN, maxW);
    if (pos.y > 170) {
      return { left: clamp(pos.x + MILO_W / 2 - maxW / 2, MARGIN, W - maxW - MARGIN), bottom: H - pos.y + 4, maxWidth: maxW };
    }
    const roomLeft = pos.x - MARGIN - 10;
    const roomRight = W - (pos.x + MILO_W) - MARGIN - 10;
    const nbRight = box ? (nbStyle.left as number) > pos.x : false;
    let side: "left" | "right" = nbRight ? "left" : "right";
    if ((side === "left" ? roomLeft : roomRight) < 170) side = side === "left" ? "right" : "left";
    const room = side === "left" ? roomLeft : roomRight;
    if (room < 170) return { left: clamp(pos.x + MILO_W / 2 - maxW / 2, MARGIN, W - maxW - MARGIN), top: pos.y + MILO_H + 6, maxWidth: maxW };
    const w = Math.min(maxW, room);
    return side === "left"
      ? { right: W - pos.x + 10, top: pos.y + 8, maxWidth: w }
      : { left: pos.x + MILO_W + 10, top: pos.y + 8, maxWidth: w };
  };
  const short = (t: string) => (t.length > 170 ? t.slice(0, 167).trimEnd() + "…" : t);
  // The "Got it" card (W2 round 12): placed from the text it shows, up to CARD_MEASURE characters (a longer text
  // scrolls inside a card of the same size, so it never moves the card), and given the room on its anchor's side as
  // its height cap. With under CARD_MIN_H there, it flips to Milo's other side (above him / below him), or else is
  // moved on screen until it has that much. Its text is the part that shrinks and scrolls (styles.css .got-it__text):
  // the Go / Cancel row always shows. It always stays on screen, side to side too.
  const cardPos = (text: string): React.CSSProperties => {
    // (measured at least a full line long: the card is CARD_W wide even for "go", so a spot only a short bubble fits
    // beside Milo is never picked for it)
    const st = bubblePos(text.length > CARD_MEASURE ? text.slice(0, CARD_MEASURE) : text.padEnd(CARD_LINE));
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    const w = Math.min(CARD_W, num(st.maxWidth) ?? CARD_W);
    const fitX = (v: number) => clamp(v, MARGIN, W - w - MARGIN);
    const x: React.CSSProperties = num(st.left) != null ? { left: fitX(num(st.left)!) } : num(st.right) != null ? { right: fitX(num(st.right)!) } : { left: fitX(pos.x + MILO_W / 2 - w / 2) };
    const out = (y: React.CSSProperties, cap: number): React.CSSProperties => ({ ...x, ...y, maxWidth: st.maxWidth ?? w, maxHeight: Math.max(CARD_MIN_H, Math.floor(cap)) });
    // (in Milo's column: a card that starts above him stops above him, and one that ends below him starts below him,
    // when that still leaves it CARD_MIN_H)
    const cardL = x.left != null ? (x.left as number) : W - (x.right as number) - w;
    const inColumn = cardL < pos.x + MILO_W && cardL + w > pos.x;
    const spare = (room: number, beside: number) => (inColumn && beside >= CARD_MIN_H ? Math.min(room, beside) : room);
    // grows up from its bottom edge (`bottom`), or down from its top (`top`): the room it has on that side
    const below = (t: number) => out({ top: t }, t < pos.y ? spare(H - t - MARGIN, pos.y - 4 - t) : H - t - MARGIN);
    const above = (b: number) => out({ bottom: b }, H - b > pos.y + MILO_H ? spare(H - b - MARGIN, H - b - (pos.y + MILO_H + 4)) : H - b - MARGIN);
    const under = pos.y + MILO_H + 6; // (just below Milo)
    const over = H - pos.y + 4; // (just above Milo, growing up)
    const bottom = num(st.bottom);
    const top = num(st.top);
    if (bottom != null) {
      const b = Math.max(MARGIN, bottom);
      if (H - b - MARGIN >= CARD_MIN_H) return above(b);
      if (H - under - MARGIN >= CARD_MIN_H) return below(under); // (flipped: under Milo)
      return above(clamp(bottom, MARGIN, H - MARGIN - CARD_MIN_H)); // (moved on screen)
    }
    const t = Math.max(MARGIN, top ?? MARGIN);
    if (H - t - MARGIN >= CARD_MIN_H) return below(t);
    if (H - over - MARGIN >= CARD_MIN_H) return above(over); // (flipped: over Milo)
    return below(clamp(t, MARGIN, H - MARGIN - CARD_MIN_H)); // (moved on screen)
  };
  // ---- Milo speaks first ----
  const showNudge = (n: Nudge, tries = 0) => {
    // a heads-up never starts while a wake waits for whisper or the student is mid-line: it waits (up to ~20 s)
    if (!canInterject()) {
      if (tries < 40) window.setTimeout(() => showNudge(n, tries + 1), 500);
      else bb("nudge_skipped", { id: n.id.split("-")[0] });
      return;
    }
    setNudge(n);
    bb("nudge", { id: n.id.split("-")[0] });
    if (newBaseRef.current) unasked.current = true;
    else sfx.chime();
    setMood("happy");
    say(n.text, { aside: true }).then(() => setBubble(null)); // a heads-up, not an answer ("that's wrong" skips it)
  };
  // the portal right now, for the nudges' timers (made once)
  const portalLive = useRef(portal);
  portalLive.current = portal;
  // welcome back after class / time away
  useEffect(
    () =>
      window.milo.onBack((awayMs) => {
        void window.milo.activity.list().then((acts) => {
          // no portal (a calendar feed only): no "Start" offer (J1)
          const n = backNudge(awayMs, Date.now(), acts, shown(radarRef.current.items, { portal: !!portalLive.current }), { portal: !!portalLive.current });
          if (!n || radarBusy.current) return;
          showNudge(n);
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  // once a day: a pile-up coming → offer to fix the week
  useEffect(() => {
    const tick = async () => {
      if (radarBusy.current || (await window.milo.pause.get().catch(() => null))?.on) return;
      const last = Number(localStorage.getItem("milo.weekNudge") || 0);
      // with a portal, only work D2L itself lists (shown); without one (a calendar feed only), neutral words (J1)
      const items = shown(radarRef.current.items, { portal: !!portalLive.current }).filter((x) => x.dueAt != null).map((x) => ({ id: x.id, title: x.title, course: x.course, dueAt: x.dueAt!, kind: x.kind === "exam" ? ("exam" as const) : undefined }));
      const n = weekNudge(items, Date.now(), last, { portal: !!portalLive.current });
      if (!n) return;
      localStorage.setItem("milo.weekNudge", String(Date.now()));
      showNudge(n);
    };
    const first = window.setTimeout(() => void tick(), 4 * 60e3);
    const t = window.setInterval(() => void tick(), 30 * 60e3);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const nudgeAct = (a: Nudge["actions"][number]) => {
    const n = nudge;
    setNudge(null);
    hover(false);
    hush();
    setBubble(null);
    bb("nudge_act", { a });
    if (a === "week") routeRef.current("what's next", false);
    else if (a === "did") setActivityOpen(true);
    else if (a === "checkup") {
      try {
        localStorage.setItem("milo.openToday", String(Date.now()));
      } catch {
        /* ignore */
      }
      void window.milo.home.open();
    }
    else if (a === "start" && n?.start) routeRef.current(`start ${n.start}`, false);
  };
  const NUDGE_LABEL: Record<Nudge["actions"][number], string> = { week: "Fix my week", did: "See what you did", start: "Start it", checkup: "Fix it", dismiss: "Later" };
  // the checkup: when something Milo needs newly breaks (Google signed out, D2L expired, a permission off), say so once
  useEffect(() => {
    const tick = async () => {
      if (radarBusy.current || (await window.milo.pause.get().catch(() => null))?.on) return;
      const items = await window.milo.checkup(portal || undefined).catch(() => null);
      if (!items) return;
      let last: string[] = [];
      try {
        last = JSON.parse(localStorage.getItem("milo.checkupBad") || "[]");
      } catch {
        /* ignore */
      }
      const line = checkupLine(items as CheckItem[], last);
      try {
        localStorage.setItem("milo.checkupBad", JSON.stringify(items.filter((i) => i.ok === false).map((i) => i.id)));
      } catch {
        /* ignore */
      }
      if (line) showNudge({ id: `checkup-${Date.now()}`, text: line, actions: ["checkup", "dismiss"] });
    };
    const first = window.setTimeout(() => void tick(), 45e3);
    const t = window.setInterval(() => void tick(), 4 * 3600e3);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal]);

  const bStyle = bubblePos();
  // what his panel offers to start: the next thing due this week
  const cardOpen = menu && newBase;
  // it stays where it opened: he may still be on his last steps of a stroll, or start on a job while it is open
  if (!cardOpen) cardFrom.current = null;
  else cardFrom.current ??= pos;
  const cardSpot = cardFrom.current ?? pos;
  // what he says, else what he hears: in the panel's sky, not in a bubble on top of it
  const cardNote = bubble ? short(bubble) : heard ? `“${short(heard)}”` : live ? short(live) : null;
  const cardDue = cardOpen ? upcoming(radar, Date.now(), 7).find((x) => x.dueAt != null && !feedOnly(radar, x)) ?? null : null;
  const seat = panelAt?.seat ?? null; // his place in it: only where he is drawn, he himself hasn't moved
  const cardTest = !!cardDue && theirTest(cardDue);

  return (
    <>
      {sweep && (
        <>
          <SweepHUD
            s={sweep}
            onStop={stopSweep}
            hover={hover}
            onFill={(f) => {
              sweepFill.current = f;
              setSweep((x) => (x ? { ...x, fill: f } : x));
              bb("sweep_mode", { fill: f });
            }}
          />
          {!lesson && !working && sweep.items.length > 0 && (
            <AnswerTags
              items={sweep.items}
              win={sweep.window}
              avoid={cardAt ? [cardAt] : []}
              onUp={setTagsUp}
              onView={(v) => {
                tagView.current = v;
                if (!v && sweep.live) setBox(null); // (the page moves: the frame goes with the tags)
              }}
              show={(it) => {
                // (his hops bring them one by one)
                const i = sweep.items.indexOf(it);
                const due = sweep.live || sweep.status === "working" ? i < sweep.index : true;
                return due ? sweep.results.find((x) => x.label === it.label) ?? null : null;
              }}
            />
          )}
          {sweep.status === "working" && sweep.items[sweep.index] && (
            <WorkCard
              item={sweep.items[sweep.index]}
              style={(() => {
                const b = sweep.items[sweep.index].box;
                const w = 300;
                const right = b.x + b.width + MILO_W + 30;
                const left = right + w < W - 16 ? right : Math.max(16, b.x - w - 20);
                return { left, top: clamp(b.y, 70, H - 200), width: w };
              })()}
            />
          )}
          {(sweep.live || sweep.status === "done" || sweep.status === "stopped") && sweep.results.length > 0 && (
            <SweepSummary s={sweep} tags={[...tagsUp.keys()]} onPlace={setCardAt} onClose={closeSweep} hover={hover} style={sweepStyle} />
          )}
        </>
      )}

      {lecAsk && !lecture && (
        <div className="lec lec-ask" role="dialog" aria-label="Recording check" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          <span className="lec-text">
            Does {lecAsk.course || "this class"} allow recording? I only listen where it's allowed.
          </span>
          <button className="kit-btn kit-btn--sm" onClick={() => void answerLecAsk(true)}>
            Yes, my professor allows it
          </button>
          <button className="kit-btn kit-btn--sm" onClick={() => void answerLecAsk(true)}>
            I have an accommodation
          </button>
          <button className="kit-btn kit-btn--sm" onClick={() => void answerLecAsk(false)}>
            No, don't record
          </button>
        </div>
      )}
      {lecture && (
        <div className="lec" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          <span className="lec-dot" />
          <span className="lec-text">
            Listening{lecture.course ? ` · ${lecture.course}` : ""} · {minutesText(clock - lecture.startedAt)}
          </span>
          <span className="lec-meter">
            <i style={{ width: `${Math.min(100, Math.round(lectureLevel * 900))}%` }} />
          </span>
          <button className="kit-btn kit-btn--sm" onClick={() => void stopLecture()}>
            Stop
          </button>
          <button className="kit-btn kit-btn--sm" title="Stop and delete this recording. No notes are made." onClick={() => void notInThisClass()}>
            Not in this class
          </button>
          {lectureWarn && <div className="lec-warn">{lectureWarn}</div>}
        </div>
      )}
      {feedback !== null && (
        <FeedbackPanel
          start={feedback}
          style={{ right: 18, top: activityOpen ? 300 : 14, width: 340 }}
          hover={hover}
          onSay={(t) => void say(t).then(() => setBubble(null))}
          onClose={() => {
            setFeedback(null);
            hover(false);
          }}
        />
      )}
      {wrong && (
        <WrongReportPanel
          exchange={wrong.exchange}
          correction={wrong.correction}
          startOn={wrong.list ? "list" : undefined}
          style={{ right: 18, top: activityOpen || feedback !== null ? 300 : 14, width: 340 }}
          hover={hover}
          onSay={(t) => void say(t, { aside: true }).then(() => setBubble(null))}
          onClose={() => {
            setWrong(null);
            hover(false);
          }}
        />
      )}
      {activityOpen && (
        <ActivityPanel
          onFeedback={() => setFeedback("")}
          style={{ right: 18, top: 14, width: 340, maxHeight: H - 40 }}
          hover={hover}
          onSay={(t) => void say(t).then(() => setBubble(null))}
          onClose={() => {
            setActivityOpen(false);
            hover(false);
          }}
        />
      )}
      {briefRun > 0 && portal && <BriefLoader key={briefRun} url={portal} onResult={onBrief} />}
      {brief && !signIn && (
        <BriefCard
          greeting={greeting()}
          state={brief}
          style={{ ...rpStyle, height: "auto", maxHeight: H - 32 }}
          portal={portal}
          onSetPortal={setPortalUrl}
          onSignIn={() => setSignIn(true)}
          onOpenPortal={() => window.milo.openUrl(portal)}
          onClose={() => {
            setBrief(null);
            hover(false);
          }}
          hover={hover}
        />
      )}
      {signIn && portal && (
        <SignInPanel
          url={portal}
          style={{ right: 16, top: 16, width: Math.round(W / 2) - 24, height: H - 32 }}
          hover={hover}
          onDone={() => {
            setSignIn(false);
            void ensureFeed();
            if (setup) scanRadar(); // during setup: quietly fill the radar; the brief comes when setup ends
            else startBrief(true);
          }}
        />
      )}

      {phoneSaid?.job && !homeNow.front && (
        <div className="from-phone" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
          <FromPhone M={window.milo} said={phoneSaid} />
        </div>
      )}
      {schoolPage && !signIn && <SignInPanel url={schoolPage} style={{ right: 16, top: 16, width: Math.round(W / 2) - 24, height: H - 32 }} hover={hover} onDone={() => (setSchoolPage(""), hover(false), window.milo.home.echo("school_closed", null))} />}
      {quiz && (
        <QuizPanel
          ref={quizRef}
          key={quiz.id}
          topic={quiz.topic}
          questions={quiz.questions}
          style={rpStyle}
          size={rpSize}
          onSize={setRpSize}
          onClose={closeQuiz}
          onAgain={() => startQuiz(quiz.focus)}
          hover={hover}
          say={quizSay}
          onFinished={onQuizFinished}
        />
      )}

      {tool && (
        <ToolPanel
          key={tool.id}
          request={tool.request}
          existing={tool.existing}
          style={panelStyle}
          size={rpSize}
          onSize={setRpSize}
          onClose={closeTool}
          onDone={onToolDone}
          onSaved={onToolSaved}
          hover={hover}
        />
      )}

      <KitHost
        ref={kitRef}
        style={panelStyle}
        size={rpSize}
        onSize={setRpSize}
        hover={hover}
        say={(t, o) => say(t, o).then(() => setBubble(null))}
        setBubble={setBubble}
        runTask={(t) => runTask(t, true)}
        ask={(q, options) => setOffer({ seen: q, options: options.map((o) => ({ label: o.label, say: "", run: o.run })) })}
        onOpenChange={(a) => {
          setKitApp(a);
          if (!a) {
            hush(); // stop talking about something that's no longer on screen
            setBubble(null);
            hover(false);
            setMood("idle");
          }
        }}
        briefItems={() => {
          try {
            return JSON.parse(localStorage.getItem("milo.briefItems") || "[]");
          } catch {
            return [];
          }
        }}
      />
      {ringOpen && (
        <KitRing
          center={{ x: pos.x + MILO_W / 2, y: pos.y + MILO_H / 2 }}
          hover={hover}
          onClose={() => {
            setRingOpen(false);
            hover(false);
          }}
          onPick={(a) => openKitVia(a, "", { via: "button", sure: true, spoken: false })}
        />
      )}
      {researchQ && (
        <ResearchPanel
          key={researchQ.id}
          question={researchQ.q}
          history={researchTurns}
          style={panelStyle}
          size={rpSize}
          onSize={setRpSize}
          onClose={closeResearch}
          onDone={onResearchDone}
          hover={hover}
        />
      )}

      {flag && <Highlight key={`flag-${flag.box.x}-${flag.box.y}`} box={flag.box} dim={false} locked warn />}
      {box && !(lesson && boxStale) && shownBox && <Highlight key={locked ? "locked" : "guess"} box={shownBox} dim={!lesson && !sweep} locked={locked} faded={pageView.moving} label={lesson ? partLabel(plan, partIdx) : ""} />}
      {box && followOn && (pageChanged || (boxStale && pageView.hint) || partUnseen) && (
        <BoxHint
          at={partUnseen && pageView.vis ? { ...placed(wholeBox.current ?? box, pageView.map), y: pageView.vis.top } : placed(wholeBox.current ?? box, pageView.map)}
          line={pageChanged ? PAGE_CHANGED_LINE : partUnseen ? scrollToPartLine(partLabel(plan, partIdx)) : scrollBackLine(problemLabel.current)}
          hover={hover}
          onLookAgain={() => {
            if (!pageChanged) return void lookAgainRef.current("tap");
            // a new layout: look at the whole problem again (their tap)
            look(lessonMode, lastRequest.current, null);
          }}
        />
      )}
      {lesson && box && !boxStale && !pageChanged && plan && isMulti(plan) && partIdx >= 0 && shownBox && (
        <PartStrip
          box={shownBox}
          label={partLabel(plan, partIdx)}
          mode={lessonMode}
          canNext={partIdx < plan.parts.length - 1}
          canBack={partIdx > 0}
          hover={hover}
          onNext={() => partCtl.current?.nav({ kind: "next" }, true)}
          onBack={() => partCtl.current?.nav({ kind: "back" }, true)}
          onDoIt={() => {
            // Milo works every part and shows the work in his notebook, then waits. Nothing is typed in or turned in.
            setMode("do");
            look("do", lastRequest.current, wholeBox.current ?? box);
          }}
        />
      )}

      {box &&
        !boxStale &&
        others.map((o, i) => {
          const ob = seen(placed(o.box, pageView.map), pageView.vis);
          if (!ob) return null;
          return (
          <button
            key={i}
            className="other-tag"
            style={{ left: ob.x - 8, top: Math.max(2, ob.y - 14), animationDelay: `${0.4 + i * 0.08}s` }}
            onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)}
            onMouseLeave={() => hover(false)}
            onClick={() => look(lessonMode, `question ${o.label}`, ob)}
            title={`Switch to ${o.label}`}
          >
            {/^[0-9a-z]{1,3}$/i.test(o.label) ? `#${o.label}` : o.label}
          </button>
          );
        })}

      {lesson && (
        <Notebook
          ref={notebookRef}
          key={lesson.topic + lessonMode}
          lesson={lesson}
          mode={lessonMode}
          revealed={revealed}
          finished={finished}
          style={nbStyle}
          hover={hover}
          onSkip={skipAhead}
          onClose={closeLesson}
          plan={plan}
          onSwitchMode={(m) => {
            setMode(m);
            // their own box: the same fast road, in the other mode
            if (showWritten.current === runId.current && areaOn.current) return void look(m, m === "do" ? SNAP_ASK : "Help me with what is in the box I picked.", null, false, { snap: true });
            look(m, lastRequest.current, wholeBox.current ?? box);
          }}
          onFeedback={onFeedback}
          grading={{
            say: (t: string) => say(t).then(() => setBubble(null)),
            mood: (md: string) => setMood(md as Mood),
            // (captured when the check starts: a grade that comes back after a move, a new lesson or a close is dropped)
            alive: () => {
              const id = runId.current;
              const tok = partRun.current;
              const L = lessonRef.current;
              return () => id === runId.current && tok === partRun.current && L === lessonRef.current;
            },
            // after his give-up line ("Try it again?") the mic opens again, as after his other lines in a voice lesson
            listen: () => {
              if (voiceSession.current) void listen();
            },
          }}
          onMic={talk}
          home={
            newBase
              ? {
                  here: lessonClass.current,
                  classes: async () => (await window.milo.kit.classes()).classes.map((c) => ({ id: c.id, name: c.name })),
                  save: async (to) => {
                    const id = await window.milo.work.save({ solved: true, lines: solvedLines(lesson), said: "", title: solvedTitle(lesson), course: to?.name ?? "", classId: to?.id ?? null });
                    return typeof id === "string" ? id : null;
                  },
                  open: (id) => {
                    void window.milo.home.open();
                    // (a Home base that was closed is told once it says it is there)
                    const from = Date.now(), tell = () => (homeIsOpen.current ? void window.setTimeout(() => window.milo.home.echo("open_work", id), was ? 50 : 900) : Date.now() - from < 20e3 && void window.setTimeout(tell, 200)), was = homeIsOpen.current;
                    tell();
                    closeLesson();
                  },
                }
              : undefined
          }
          listening={earState === "hearing" || (earState === "waiting" && ears.current?.mode === "once")}
        />
      )}

      <div
        className="milo-wrap"
        data-home={drawnOnScreen(homeNow) ? undefined : ""}
        data-seat={seat ? "" : undefined}
        style={{ left: pos.x, top: pos.y, width: MILO_W, height: MILO_H, ...(seat ? { left: cardSpot.x, top: cardSpot.y, translate: `${seat.x - cardSpot.x - MILO_W / 2}px 0`, transform: `translateY(${seat.y - cardSpot.y - MILO_H + 10}px)` } : {}), visibility: setup && !newBase ? "hidden" : undefined }}
        onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)}
        onMouseLeave={() => !chatOpen && hover(false)}
        onClick={() => {
          if (speaking) {
            interrupted.current = true;
            hush();
            setBubble(null);
            return;
          }
          if (lesson) return;
          if (chatOpen) return closeChat();
          setOffer(null);
          setMenu((m) => !m);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          hover(true);
          setMood("looking");
        }}
        onDragLeave={() => setMood("idle")}
        onDrop={onDropToMilo}
        title="Click me · Cmd+Shift+Y = look at my screen"
      >
        {drawnOnScreen(homeNow) && (earState === "hearing" || (earState === "waiting" && ears.current?.mode === "once")) && (
          <div className="ear-ring" style={{ transform: `scale(${1 + level * 0.6})` }} />
        )}
        {drawnOnScreen(homeNow) && <Milo mood={mood} facing={facing} speaking={speaking} character={character} />}
        {watching && !working && !pending && !sweep && (
          <button
            className="watch-pill"
            onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)}
            onClick={(e) => {
              e.stopPropagation();
              setWatch(false);
            }}
            title="Stop watching"
          >
            <span className="watch-eye" /> Watching · Stop
          </button>
        )}
        {answering && !pending && <div className="ears-on ears-on--answer">Listening… {answering}</div>}
        {micLive && !answering && (
          <button
            className={`mic-live ${earState === "hearing" ? "mic-live--hot" : ""}`}
            onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)}
            onClick={(ev) => {
              ev.stopPropagation();
              void micOff("pill");
            }}
            title="Milo's mic is on. Click to turn it off (⌘⇧0)"
            aria-label="Mic is on. Stop listening"
          >
            <span className="mic-live__dot" aria-hidden="true" />
            {lecture ? "Recording class" : handsFree ? "Mic on · say “Hey Milo”" : "Mic on"} · Stop
          </button>
        )}
      </div>

      {bubble && !setup && !(menu && newBase) && bubbleOnScreen(homeNow, bubble === sentHome.current) && <Bubble text={short(bubble)} style={bStyle} />}
      {clipsOffer > 0 && !setup && (
        <div className="clips-offer" role="dialog" aria-label="Saved audio clips" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          <b>Delete old recordings and logs?</b>
          <small>
            An older version of me kept {clipsOffer} file{clipsOffer === 1 ? "" : "s"} on this Mac with what my mic heard (short recordings and logs). They might include other people talking. I don't keep that anymore.
          </small>
          <span>
            <button className="clips-offer__yes" onClick={() => void clipsDone(true)}>Delete them</button>
            <button onClick={() => void clipsDone(false)}>Keep them</button>
          </span>
        </div>
      )}
      {menu && !pending && newBase && (
        <MiloCard
          style={placeCard(W, H, { x: cardSpot.x, y: cardSpot.y, w: MILO_W, h: MILO_H }).style}
          seated={drawn}
          onMilo={() => (speaking ? ((interrupted.current = true), hush(), setBubble(null)) : (setMenu(false), hover(false)))}
          note={cardNote}
          signs={watching || micLive}
          listening={earState !== "off" && ears.current?.mode === "once"}
          level={earState !== "off" && ears.current?.mode === "once" ? level : 0}
          onPlace={setPanelAt}
          due={cardDue && { title: cardDue.title, course: cardDue.course, when: `${cardDue.kind === CLOSES ? "closes " : cardTest ? "" : "due "}${whenText(cardDue.dueAt, Date.now(), cardDue.due)}`, test: cardTest }}
          onDue={() => {
            setMenu(false);
            hover(false);
            if (!cardDue) return;
            typedAsk.current = true; // a click: he never opens the mic for it
            const item = { title: cardDue.title, course: cardDue.course, due: cardDue.due };
            chooseHow(item, true, cardTest);
          }}
          onDrop={(e) => (setMenu(false), hover(false), onDropToMilo(e))}
          onGaze={(at) => setNewMiloLive({ attend: at })}
          draft={cardDraft}
          hover={hover}
          onClose={() => (setMenu(false), hover(false))}
          onAsk={(text) => {
            setMenu(false);
            hover(false);
            setMessages((m) => [...m, { role: "user", content: text, at: Date.now() }]);
            routeRef.current(text, false);
          }}
          onDoor={(d) => {
            setMenu(false);
            if (d !== "talk") typedAsk.current = true; // a click: he never opens the mic for it
            if (d === "snap") return void ((snapFor.current = null), setPicking({ solve: true }));
            hover(false);
            if (d === "look") void handleThis("handle this");
            else if (d === "talk") closeTalk("card") ? (pendingRef.current && cancelPending(), setBubble(null)) : talk();
            else void window.milo.home.open();
          }}
        />
      )}
      {menu && !bubble && !pending && !newBase && (
        <div className="qmenu" style={bStyle} role="menu" aria-label="Milo" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          {(
            [
              ["👀", "Handle this", "I look and offer options", () => void handleThis("handle this")],
              ["🗓️", "What's next?", "Fix my week", () => routeRef.current("what's next", false)],
              ["✅", "Check this", "Find mistakes in my work", () => routeRef.current("check my work", false)],
              ["⬚", "Pick an area", "Drag a box over what you need (⌘⇧2)", () => setPicking({})],
              ["💬", "Chat", "Ask me anything", () => openChat()],
              ["🏠", "Aevos", "Everything in one place", () => void window.milo.home.open()],
              ["⏻", "Turn Milo off", "Quit Milo (⌘Q)", () => window.milo.quit()],
            ] as const
          ).map(([icon, label, sub, go]) => (
            <button
              key={label}
              role="menuitem"
              className="qmenu__item"
              onClick={(e) => {
                e.stopPropagation();
                setMenu(false);
                go();
              }}
            >
              <span className="qmenu__icon" aria-hidden="true">
                {icon}
              </span>
              <span>
                <b>{label}</b>
                <em>{sub}</em>
              </span>
            </button>
          ))}
          <div className="qmenu__hint">Or just say “Milo, …”. Drop a file on me too.</div>
        </div>
      )}
      {preflight && !bubble && !menu && !pending && (
        <div className="pf" style={bStyle} role="dialog" aria-label="Check this" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          <div className="pf__head">
            <b>Check this</b>
            <span className="pf__beta">BETA</span>
            <button className="offer__x" aria-label="Close" onClick={() => (setPreflight(null), hover(false))}>
              ✕
            </button>
          </div>
          <div className="pf__src">{preflight.rubricFrom ? "Checked against the rubric you copied" : preflight.requirements_seen ? "Checked against the instructions on screen" : "No rubric found. Copy it and ask again for a full check."}</div>
          {preflight.items.length === 0 && <div className="pf__ok">✓ Nothing to fix that I can see.</div>}
          {preflight.items.map((it) => (
            <div key={it.text} className={`pf__item pf__item--${it.status}`}>
              <span className="pf__tag">{it.status === "confirmed" ? "FIX" : it.status === "possible" ? "CHECK" : "CAN'T TELL"}</span>
              <div>
                <div>{it.text}</div>
                {it.quote && <em>“{it.quote}” · {it.source === "rubric" ? "rubric" : "instructions"}</em>}
              </div>
            </div>
          ))}
          <div className="pf__foot">I can be wrong. You decide what to change.</div>
        </div>
      )}
      {nudge && !bubble && !menu && !offer && !pending && (
        <div className="offer nudge" style={bStyle} role="status" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          <div className="offer__seen">{nudge.text}</div>
          <div className="offer__row">
            {nudge.actions.map((a, i) => (
              <button key={a} className={`offer__chip ${i === 0 && a !== "dismiss" ? "offer__chip--best" : ""}`} onClick={() => nudgeAct(a)}>
                {a === "start" && nudge.start ? `Start ${nudge.start.slice(0, 24)}` : NUDGE_LABEL[a]}
              </button>
            ))}
          </div>
        </div>
      )}
      {offer && !bubble && !menu && !pending && (
        <div className="offer" style={bStyle} role="dialog" aria-label="What Milo can do" onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          {offer.seen && <div className="offer__seen">{offer.seen}</div>}
          <div className="offer__row">
            {offer.options.map((o, i) => (
              <button key={o.label} className={`offer__chip ${i === 0 && !o.plain ? "offer__chip--best" : ""}`} onClick={() => pickOffer(o)}>
                {o.label}
              </button>
            ))}
            <button className="offer__x" aria-label="Never mind" onClick={() => (setOffer(null), hover(false))}>
              ✕
            </button>
          </div>
        </div>
      )}
      {proof && !pending && !cardOpen && (
        <button
          className="proof"
          style={{ ...bStyle, ...(bubble ? { transform: "translateY(-46px)" } : {}) }}
          onMouseEnter={() => hover(true)}
          onMouseMove={() => hover(true)}
          onMouseLeave={() => hover(false)}
          onClick={() => {
            window.milo.openUrl(proof.url);
            bb("proof_opened", { label: proof.label });
            setProof(null);
            hover(false);
          }}
        >
          ✓ {proof.label} ↗
        </button>
      )}
      {pending && (
        <div className="got-it" style={cardPos(pending.text)} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          <div className="got-it__label">{pending.unfinished ? "Keep going…" : "Got it"}</div>
          <div className="got-it__text">“{pending.text}{pending.unfinished ? "…" : ""}”</div>
          <div className="got-it__row">
            <button className="got-it__go" onClick={() => confirmPending(true, pending.text)}>
              <span className="got-it__fill" style={{ width: `${Math.round(pending.progress * 100)}%` }} />
              <b>Go</b>
            </button>
            <button className="got-it__cancel" onClick={cancelPending}>
              Cancel
            </button>
          </div>
          <div className="got-it__hint">{pending.needsOk ? "Click Go, or say “Milo, go”" : pending.secondsLeft ? `Starting in ${pending.secondsLeft}… keep talking to add, or say “cancel”` : "Say “go”, keep talking to add, or “cancel”"}</div>
        </div>
      )}
      {working && (
        <button
          className="stop-pill"
          style={panelAt ? { left: panelAt.x + panelAt.width / 2 - 50, top: panelAt.y >= 44 ? panelAt.y - 38 : panelAt.y + panelAt.height + 8 } : pos.y + MILO_H + 34 <= H ? { left: pos.x + MILO_W / 2 - 50, top: pos.y + MILO_H + 4 } : { left: pos.x >= 112 ? pos.x - 104 : pos.x + MILO_W + 4, top: H - 40 }}
          onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)}
          onMouseLeave={() => hover(false)}
          onClick={() => window.milo.stopTask()}
        >
          Stop (Esc)
        </button>
      )}
      {!cardOpen && !bubble && !pending && heard && <Bubble text={`“${short(heard)}”`} style={bStyle} heard />}
      {!cardOpen && !bubble && !pending && !heard && earState === "thinking" && <Bubble text={liveFinal && live ? live : "…"} style={bStyle} heard />}
      {!cardOpen && !bubble && !pending && !heard && live && earState !== "thinking" && <Bubble text={live} style={bStyle} heard live={!liveFinal} />}
      {!cardOpen && !bubble && !pending && !heard && !live && hearingDots && earState !== "thinking" && <Bubble text={HEARING_DOTS} style={bStyle} heard live />}
      {confetti && <Confetti key={confetti.seed} {...confetti} />}
      {updateReady && !setup && (
        <button className="upd-pill" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)} onClick={() => window.milo.updateInstall()} title="Restart Milo to finish updating">
          <span className="upd-dot" />
          New Milo ready{updateReady !== "new" ? ` (v${updateReady})` : ""} · <b>Restart</b>
        </button>
      )}
      {setup && lookKnown && !newBase && (
        <FirstRun
          name={name}
          setName={setNameState}
          speaking={speaking}
          say={(t) => say(t, { noBarge: true }).then(() => setBubble(null))}
          voice={voice}
          onVoice={() => {
            if (voice) hush();
            setVoice((v) => !v);
          }}
          setPortal={setPortalQuiet}
          signIn={signIn}
          openSignIn={setSignIn}
          onConnected={firstRunConnected}
          onFinish={afterFirstRun}
          hover={hover}
          log={(ev, data) => bb(ev, data ?? {})}
        />
      )}
      {job && (
        <JobCard
          job={job}
          style={{ right: 18, top: updateReady ? 56 : 14, width: 330, maxHeight: H - 40 }}
          hover={hover}
          onStop={() => void window.milo.jobStop()}
          onResume={() => void window.milo.jobResume(false)}
          onApprove={() => void window.milo.jobResume(true)}
          onClose={() => {
            setJob(null);
            hover(false);
          }}
        />
      )}
      {radarScan > 0 && portal && <BriefLoader key={`radar-${radarScan}`} url={portal} onResult={onRadarScan} />}
      {radarView && !working && (
        <RadarCard
          view={radarView}
          now={clock}
          lastScan={radar.lastScan}
          scanning={radarScan > 0}
          style={rdStyle}
          hover={hover}
          onStart={(x) => startFromRadar(x)}
          onClose={() => setRadarView(null)}
          onRefresh={() => scanRadar((ok) => ok && showRadarList(Infinity, false))}
        />
      )}
      {gp && !working && (
        <GamePlanCard
          sp={gp}
          style={gpStyle}
          hover={hover}
          lockedIn={lockOn}
          mini={gpMini}
          justDone={gpPop}
          onToggle={(i) => (gp.done.includes(i) ? undoStep(i) : void finishStep(i))}
          onWithMe={(i) => stepWithMe(i)}
          onLockIn={planLockIn}
          onClose={closePlan}
        />
      )}
      <LockIn
        ref={lockRef}
        miloPos={pos}
        onActive={setLockOn}
        api={{
          say,
          moveTo,
          setMood,
          setBubble,
          home,
          confetti: (x, y) => setConfetti({ x, y, seed: Date.now() }),
          hover,
          pos: () => posRef.current,
        }}
      />

      {paper && (
        <PaperPanel
          p={paper}
          rejected={paperOff}
          style={rpStyle}
          hover={hover}
          onToggle={paperToggle}
          onAccept={() => void paperAccept()}
          onExport={(to) => void paperExport(to)}
          onClose={() => {
            paperRun.current++;
            setPaper(null);
            setBubble(null);
            setMood("idle");
          }}
        />
      )}
      {edits && <EditsCard r={edits} style={panelStyle} hover={hover} onClose={closeWriting} onUndone={(n) => void say(`Undid ${n === 1 ? "that one" : `${n} changes`}.`).then(() => setBubble(null))} />}
      {sources && <SourcesCard r={sources} style={panelStyle} hover={hover} onClose={closeWriting} />}
      {classes && <ClassesCard r={classes} style={panelStyle} hover={hover} onClose={closeWriting} />}
      {asking && <QuestionsCard key={asking.run} name={asking.name} spec={asking.spec} style={panelStyle} hover={hover} onWrite={(a) => void writeAssignment(asking.run, a)} onClose={() => (setAsking(null), setWork(null), hover(false))} />}
      {assign && !asking && (
        <WorkPanel
          w={assign}
          style={panelStyle}
          hover={hover}
          onHelp={() => {
            const it = lastItem.current;
            setWork(null);
            if (it) void startHomework(`${it.title} ${it.course}`.trim(), true, { target: "", here: false }, it);
          }}
          onTeach={() => {
            const it = lastItem.current;
            setWork(null);
            if (it) void teachFirst(it);
          }}
          onRetry={() => void writeAssignment(assign.run, lastAnswers.current)}
          onClose={() => (setWork(null), hover(false))}
        />
      )}
      {discussion && (
        <DiscussionCard
          key={JSON.stringify(discussion.draft)} // (a rewrite can start with the same words, and a reply alone has no post)
          r={discussion}
          style={panelStyle}
          hover={hover}
          busy={writingBusy}
          onEdit={(d) => void (onDraftCard.current = d)}
          onChange={(how, cur) => void startDiscussion(lastAsk.current, how, cur)}
          onPost={(d) => void postDiscussion(d)}
          onClose={closeWriting}
        />
      )}
      {picking && <AreaPicker onDone={areaPicked} onCancel={() => ((snapFor.current = null), picking.fromHome && void window.milo.home.open(), setPicking(null), hover(false))} hover={hover} />}
      {areaFlash && !picking && <AreaFlash key={areaFlash.id} box={areaFlash.box} label={areaFlash.label} />}
      {chatOpen && (
        <div className="mc" style={chatTucked ? { ...chatStyle, visibility: "hidden", pointerEvents: "none" } : chatStyle} aria-hidden={chatTucked || undefined} data-tucked={chatTucked || undefined} onMouseEnter={() => hover(true)} onMouseMove={() => hover(true)} onMouseLeave={() => hover(false)}>
          {/* header: who, how he's doing, and three quiet buttons */}
          <div className="mc__head">
            <span className="mc__avatar" aria-hidden="true">
              {newBase ? <BlockIcon size={24} /> : character === "frog" ? "🐸" : "🐵"}
            </span>
            <div className="mc__who">
              <b>Milo</b>
              <span className={`mc__status ${busy ? "is-busy" : handsFree ? "is-live" : ""}`}>{busy ? "Thinking…" : handsFree ? "Listening for “Milo”" : "Ready"}</span>
            </div>
            <button className={`mc__icon ${chatMore ? "is-on" : ""}`} onClick={() => setChatMore((v) => !v)} title="Settings" aria-label="Settings" aria-expanded={chatMore}>
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8.6 1.5h2.8l.4 2.3c.5.2 1 .5 1.4.8l2.2-.8 1.4 2.4-1.8 1.5a5 5 0 0 1 0 1.6l1.8 1.5-1.4 2.4-2.2-.8c-.4.3-.9.6-1.4.8l-.4 2.3H8.6l-.4-2.3c-.5-.2-1-.5-1.4-.8l-2.2.8-1.4-2.4 1.8-1.5a5 5 0 0 1 0-1.6L3.2 6.2l1.4-2.4 2.2.8c.4-.3.9-.6 1.4-.8zM10 7.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z" /></svg>
            </button>
            <button className="mc__icon" onClick={() => (closeChat(), setRingOpen(true))} title="Milo's apps: Study, Sketch, Notes, Sheet, Planner" aria-label="Milo's apps">
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M4 3h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm8 0h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 11h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zm8 0h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z" /></svg>
            </button>
            <button className="mc__icon" onClick={() => void window.milo.home.open()} title="Open Aevos" aria-label="Open Aevos">
              <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M10 2.5 2.5 8.6V17a.8.8 0 0 0 .8.8h4.4v-5h4.6v5h4.4a.8.8 0 0 0 .8-.8V8.6z" /></svg>
            </button>
            <button className="mc__icon" onClick={() => window.milo.quit()} title="Turn Milo off (⌘Q)" aria-label="Turn Milo off">
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" d="M10 2.8v6.4M6.1 5.2a6 6 0 1 0 7.8 0" /></svg>
            </button>
            <button className="mc__icon" onClick={closeChat} title="Close" aria-label="Close">
              <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="m5 5 10 10M15 5 5 15" /></svg>
            </button>
          </div>

          {chatMore ? (
            /* settings: one clean list instead of a wall of chips */
            <div className="mc__more">
              {(
                [
                  ["Hands-free", "Listens for “Milo” on this Mac. Off after 10 quiet minutes", handsFree, () => void toggleHandsFree()],
                  ["Voice", "Milo talks out loud", voice, () => setVoice((v) => !v)],
                  ["Natural voice", freeVoice ? "Off: using your Mac's free voice" : "On: the real Milo voice", !freeVoice, () => setFree(!freeVoice)],
                  ["Sounds", "Little clicks and dings", sounds, () => (setSounds(!sounds), setSoundsState(!sounds))],
                  ...[lookRow(newLook, setNewLook)].filter((r) => r !== null),
                ] as [string, string, boolean, () => void][]
              ).map(([label, sub, on, flip]) => (
                <button key={label} className="mc__row" role="switch" aria-checked={on} onClick={flip}>
                  <span>
                    <b>{label}</b>
                    <small>{sub}</small>
                  </span>
                  <i className={`mc__switch ${on ? "on" : ""}`} aria-hidden="true" />
                </button>
              ))}
              <div className="mc__row mc__row--static">
                <span>
                  <b>Chrome helper</b>
                  <small>{chromeOn === "old" ? EXTENSION_OLD : chromeOn ? "Connected. Web tasks are fast." : "Not connected. Open Chrome and it connects."}</small>
                </span>
                <i className={`mc__dot ${chromeOn === true ? "ok" : ""}`} aria-hidden="true" />
              </div>
              <button className="mc__row" onClick={() => setCharacter((c) => (c === "frog" ? "monkey" : "frog"))}>
                <span>
                  <b>Character</b>
                  <small>{CHARACTERS[character].label}</small>
                </span>
                <em>Switch</em>
              </button>
              <label className="mc__row mc__row--name">
                <span>
                  <b>Your name</b>
                </span>
                <input value={name} onChange={(e) => setNameState(e.target.value.slice(0, 30))} placeholder="So Milo can greet you" />
              </label>
              <div className="mc__foot">
                <button onClick={() => void window.milo.home.open()}>Account &amp; more in Aevos</button>
                <button onClick={() => setWrong({ exchange: null, list: true })}>My “got it wrong” reports</button>
                <span>
                  <button onClick={() => window.milo.openLogs()}>Logs</button>
                  <button className="mc__quit" onClick={() => window.milo.quit()} title="⌘Q">
                    Quit Milo
                  </button>
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="mc__list" ref={listRef}>
                {messages.length === 0 && !busy && (
                  <div className="mc__empty">
                    <b>{name ? `Hey ${name}. What are we working on?` : "What are we working on?"}</b>
                    <div className="mc__sugs">
                      {["What's due this week?", "Help with this", "Lock in for 25 minutes", "Quiz me"].map((q) => (
                        <button
                          key={q}
                          onClick={() => {
                            if (q === "Help with this") return void handleThis("handle this");
                            setMessages((m) => [...m, { role: "user", content: q }]);
                            routeRef.current(q, false);
                          }}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                    {tools.length > 0 && (
                      <div className="mc__tools">
                        <small>Your tools</small>
                        {tools.slice(0, 4).map((t) => (
                          <button key={t.id} onClick={() => openTool(t)}>
                            {t.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {messages.map((m, i) => (
                  <div key={i} className={`mc__msg mc__msg--${m.role}`}>
                    {m.content}
                    {m.role === "assistant" && messages.slice(0, i).some((x) => x.role === "user") && (
                      <button className="mc__wrong" title="Milo got this wrong" aria-label="Milo got this wrong" onClick={() => openWrongAt(i)}>
                        Not right?
                      </button>
                    )}
                  </div>
                ))}
                {busy && (
                  <div className="mc__msg mc__msg--assistant mc__typing" aria-label="Milo is thinking">
                    <i />
                    <i />
                    <i />
                  </div>
                )}
              </div>

              {/* screen help: pick how much help, then one button */}
              <div className="mc__look">
                <div className="mc__seg" role="radiogroup" aria-label="How much help">
                  {(["teach", "help", "do"] as MiloMode[]).map((m) => (
                    <button key={m} role="radio" aria-checked={m === mode} className={m === mode ? "on" : ""} onClick={() => setMode(m)}>
                      {m === "teach" ? "Teach" : m === "help" ? "Hint" : "Do it"}
                    </button>
                  ))}
                </div>
                <button className="mc__lookbtn" onClick={() => look(mode, "")} disabled={busy}>
                  Look at my screen
                </button>
              </div>

              <form
                className="mc__input"
                onSubmit={(e) => {
                  e.preventDefault();
                  send();
                }}
              >
                <input
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask Milo anything…"
                  onKeyDown={(e) => e.key === "Escape" && closeChat()}
                />
                <button type="button" className="mc__mic" onClick={talk} title="Talk (⌘⇧Space)" aria-label="Talk to Milo">
                  <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M10 12.5a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v4.5a3 3 0 0 0 3 3zm5-3a.8.8 0 0 0-1.6 0 3.4 3.4 0 0 1-6.8 0 .8.8 0 0 0-1.6 0 5 5 0 0 0 4.2 4.9V16H7.5a.8.8 0 0 0 0 1.6h5a.8.8 0 0 0 0-1.6h-1.7v-1.6A5 5 0 0 0 15 9.5z" /></svg>
                </button>
                <button type="submit" className="mc__send" disabled={busy || !input.trim()} aria-label="Send">
                  <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M10 3.5a.9.9 0 0 1 .64.26l5 5a.9.9 0 1 1-1.28 1.28L10.9 6.58V16a.9.9 0 1 1-1.8 0V6.58L5.64 10.04a.9.9 0 0 1-1.28-1.28l5-5A.9.9 0 0 1 10 3.5z" /></svg>
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </>
  );
}
