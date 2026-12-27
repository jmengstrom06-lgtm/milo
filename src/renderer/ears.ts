// Milo's microphone: captures audio, detects when you start and stop talking (voice activity
// detection), and hands each finished utterance over as a 16 kHz WAV.
//
// Modes:
//   "off"    mic closed
//   "once"   listen for one thing you say (push-to-talk / follow-up), then close
//   "always" hands-free: keep listening; the app only acts on lines that start with "Milo"
//
// Hands-free privacy gate: in "always" mode, when nobody is talking to Milo yet, NOTHING goes to the cloud. Each
// line is held here and checked for "Milo" ON this Mac (wakeCheck: whisper.cpp in the main process): at the first
// short pause or ~3 s in, then every further ~3 s while it goes on, then whatever is left when it ends. Only a
// line that said "Milo" is handed on (streamed or transcribed in the cloud), and only FROM the check window that
// heard it: whatever was said before that window (other people, up to ~18 s of it) never leaves the Mac.
// "Hey Milo" said alone never leaves the Mac at all: it just wakes him (onWake). Every other line is dropped,
// unheard, unsaved, unlogged. Push-to-talk, a follow-up and an answer Milo asked for skip the gate:
// the student is clearly talking to him. (Dec 3 2026: hands-free streamed a whole class to the cloud.)
//
// The wake engine (Dec 2026): Milo's own wake word model in the main process (src/main/wakeEngine.ts) hears every
// frame while hands-free waits, and answers in a fraction of a second. A "strict" hit chimes and shows he's
// listening AT ONCE, but the audio from the hit on is HELD on this Mac: nothing streams, nothing shows on screen,
// until whisper on this Mac hears the exact name (within SECOND_OPINION_MS). Then the held audio goes on, from the
// hit. Not confirmed (no, a mishearing, busy, rationed, missing, an error, late): the held audio is deleted, he
// relaxes, a label is logged. Nothing ever leaves the Mac on an unconfirmed wake. An "unsure" hit is checked by
// whisper first (no chime until then). The whisper checks above still run for every line the engine did not wake on
// (engineSoleEar is off): the engine only makes waking faster, it never makes him deaf to a voice it hasn't learned.
// Engine not loaded, failed, paused or behind: the whisper gate alone, exactly as before (fail closed, never open).
// Engine confirmations have their own ration (MAX_ENGINE_CONFIRMS_MIN). After any non-confirmation, strict hits are
// checked BEFORE he chimes for 30 s. An engine answer from before a pause, a mute or a mode change never acts, and
// neither does one that arrives seconds late.

import { afterWakeQuietMs } from "./endOfTurn";

export type EarMode = "off" | "once" | "always";
/** After one press the mic takes requests for this long; the line being said is always finished first. */
export const TALK_MAX_MS = 60_000;
export type EarState = "off" | "waiting" | "hearing" | "timeout";

const RATE = 16000;
const FRAME = 1024; // 64 ms per frame at 16 kHz
const PRE_ROLL = 12; // ~770 ms kept from before speech starts (so soft first words aren't lost)
import { bargeBar, BARGE_HITS, BARGE_WINDOW, talkedOver } from "./bargeRule";
import { answerLine } from "../main/answerLine"; // (pure: L3 round 2 asks it which window lines were short answers)
const WARMUP_FRAMES = 13; // ~830 ms at the start of each line: just learn Milo's own loudness
const BARGE_FRAMES_LOUD = 3; // ~190 ms if you're clearly louder than usual
const START_FRAMES = 4; // ~256 ms of voice to count as speech
const MIN_VOICED_S = 0.5; // shorter than this is a cough/click, not words (unless it said "Milo": see SHORT_MIN_S)
// Hands-free: "Hey Milo" on its own is short (the log's voiced time: 0.06 to 0.26 s, on top of the ~0.26 s that
// started the recording). Anything with at least this much voice after the start is checked for "Milo" on this
// Mac before it's dropped. Less than this (a cough, a click, a door) is dropped without a check.
export const SHORT_MIN_S = 0.15;
/** On-device checks are rationed: at most this many per line (a 20 s line needs 7 plus the tail)... */
export const MAX_CHECKS_LINE = 8;
/** ...and this many per minute overall (a noisy room can't keep whisper running flat out). Over it = "no". */
export const MAX_CHECKS_MIN = 24;
const VOICE_RATIO = 0.45; // share of energy that must sit in the human-voice band (300-3400 Hz)
const END_SILENCE = 28; // ~1.8 s of quiet ends the utterance (plain quiet room)
const END_NO_VOICE = 38; // ~2.4 s without YOUR voice ends it, even if other people keep talking
const MAX_FRAMES = Math.round((25 * RATE) / FRAME); // 25 s cap (push-to-talk)
const MAX_FRAMES_HF = Math.round((20 * RATE) / FRAME); // 20 s cap in hands-free so background chatter can't hang him
const FOLLOW_FRAMES = Math.round((5 * RATE) / FRAME); // after you finish a sentence, keep listening 5 s more for the rest
const ONCE_TIMEOUT = Math.round((7 * RATE) / FRAME); // give up after 7 s of nothing
const ONCE_TIMEOUT_MS = (ONCE_TIMEOUT * FRAME * 1000) / RATE; // (the same 7 s on the clock: how long a claim lasts)
// Smart ears (Deepgram Flux): the mic still notices when you START talking (so we only stream, and pay,
// while you're talking), but Flux decides when you're DONE from what you said.
const STREAM_IDLE = Math.round((6 * RATE) / FRAME); // close the stream after 6 s with nobody talking
const FLUX_NUDGE = Math.round((3.2 * RATE) / FRAME); // ~3 s of real quiet and Flux still hasn't ended it: ask Flux to finish now
const FLUX_WAIT = Math.round((2.5 * RATE) / FRAME); // after asking, give Flux this long to send the words back
export const WAKE_HEAD = Math.round((3 * RATE) / FRAME); // a hands-free line is first checked for "Milo" at ~3 s (or its first pause)
export const WAKE_STEP = WAKE_HEAD; // ...then again after every ~3 s more of it, so "Milo" later in the line is heard too
export const WAKE_OVERLAP = Math.round((1 * RATE) / FRAME); // each later check starts ~1 s back, so "Milo" is never cut in half
const PAUSE_CHECK = 5; // ~0.3 s of quiet after some voice: check now ("Hey Milo" ... is answered sooner)
/** "woke": the audio said "Milo" (exact) with a request. "woke_alone": it said only "(hey) Milo", exact.
 *  "woke_fuzzy": only the name, misheard ("My low."): a guess. He wakes, but that line is never sent anywhere, not
 *  even what was said after the name, and it earns no trust. "busy": not checked (a backlog, or the ration ran
 *  out): the same as "no", but that audio still counts as unchecked. */
export type WakeResult = "woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy" | `cmd:${string}` | `said:${string}`;
/** L3: his check question and the lesson's answer, for the 5 s answer window (same shape as src/main/answerLine.ts). */
export type AnswerAsk = { question: string; answer: string };
/** A line said over him during a lesson that this Mac read and judged to be for him (src/main/lessonLine.ts). */
export const isSaid = (r: WakeResult): r is `said:${string}` => typeof r === "string" && r.startsWith("said:");
/** A line that talked over him is read whole on this Mac only up to this long (a question, not a speech). */
const BARGE_LINE_MAX_S = 9;
/** A line that begins this soon after he finished speaking, during a lesson, is read on this Mac the same way. */
const LESSON_REPLY_MS = 20_000;
/** L3 (Dec 12, 2:41 pm, Jake's decision): after his check line ("Your turn. What do you get?") a short answer begun
 *  within this long of the line's end counts with no "Milo" (judged on this Mac: src/main/answerLine.ts). */
const ANSWER_WINDOW_MS = 5000;
/** answerAsked() arms his NEXT line only, and only if that line starts this soon (the app calls it right before
 *  it says the check line; a line said on screen only never mutes the mic, and must not leave the arm for later). */
const ANSWER_ARM_MS = 2000;
const REPLY_CHAIN_MAX = 2;
/** "Milo" ... (a breath) ... the request: a line this young when the name is confirmed is that request. */
const PROMOTE_MAX_S = 3;
const isWoke = (r: WakeResult) => r === "woke" || r === "woke_alone" || r === "woke_fuzzy";
/** A lesson control the on-device check heard in a line with no "Milo" ("next", "go back"): only while a lesson
 *  is up. The line itself is never sent anywhere. */
export const isCommand = (r: WakeResult): r is `cmd:${string}` => typeof r === "string" && r.startsWith("cmd:");
/** A control is a short line on its own ("next"): longer lines are talk, whatever a piece of them sounded like. */
/** An "unsure" engine hit this sure is probably the name: he looks like he's listening while it's checked. */
export const MAYBE_NAME = 0.5;
/** The connection got ready at a probable "Milo": closed after this long if the name is not confirmed, kept (still
 *  silent) up to EARLY_KEEP_MS once it is and he is waiting for the request; opened at most this often. */
export const EARLY_OPEN_MS = 5000;
export const EARLY_KEEP_MS = 9000;
export const EARLY_OPEN_MAX_MIN = 6;
export const CMD_MAX_S = 6; // the whole line, with its lead-in and the quiet that ended it
export const CMD_MAX_VOICED_S = 2; // the talking in it ("just do part C" is about 1.2 s)
/** While a lesson's controls are listened for: a short word starts a line sooner (a quiet "next" is ~0.2 s), and
 *  a short line ends sooner, so the box moves about a second after the word, not three. */
const CMD_START_FRAMES = 2;
const CMD_END_SILENCE = 14; // ~0.9 s
const CMD_LINE_FRAMES = PRE_ROLL + 45; // only lines up to ~3.6 s end early
/** gated: a hands-free line held for the wake word (the "missed my name" hint only counts these). */
export type DropInfo = { why: "too_short" | "too_quiet_not_you" | "no_wake_word" | "no_words" | "mic_closed" | "after_name"; level: number; userLevel: number; gated: boolean };
type Gate = "none" | "pending" | "open" | "discard" | "confirm" | "held"; // discard: the rest of this line is thrown away on this Mac; confirm: an unsure engine hit is being checked on this Mac (nothing sent); held: a strict hit woke him, its audio waits here for whisper (nothing sent)
/** The wake engine's answer for one frame (src/main/wakeEngine.ts FeedReply). */
export type EngineReply = { ok: true; hit: { kind: "strict" | "unsure"; score: number; at: number; firedAt?: number } | null } | { ok: false; why: string };
const HIST = Math.round((2.6 * RATE) / FRAME); // ~2.6 s of recent frames, for the unsure-hit check
const CONFIRM_BACK = 2 * RATE; // the unsure-hit check hears the 2 s before the hit
const ENGINE_LATE_MS = 2000; // an engine answer this late: it's stuck, use the whisper gate
/** An engine hit's confirmation (whisper on this Mac) gets this long; no answer in time = not confirmed: its held
 *  audio is deleted, nothing is sent. */
export const SECOND_OPINION_MS = 2500;
/** Engine hits that get a whisper confirmation per minute (their own ration, apart from the gate's MAX_CHECKS_MIN).
 *  Over it, engine hits are ignored for the rest of the minute; the whisper gate still checks every line. */
export const MAX_ENGINE_CONFIRMS_MIN = 6;
/** Whisper just disagreed with a strict hit (a sound-alike fooled the engine): for this long, strict hits are
 *  checked by whisper BEFORE he wakes (like unsure ones), so a room that keeps saying "my low" gets at most one
 *  unproven window per 30 s, and nothing more is sent on the engine's word alone. Never deaf: only slower. */
export const REJECT_HOLD_MS = 30_000;
const frameRms = (f: Float32Array) => {
  let s = 0;
  for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  return Math.sqrt(s / f.length);
};

export class Ears {
  mode: EarMode = "off";
  private muted = false;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private proc: ScriptProcessorNode | null = null;

  private ring: Float32Array[] = [];
  private speech: Float32Array[] = [];
  private speaking = false;
  /** Milo just asked you a question: an answer is EXPECTED, so a quick soft "yes" must count (Alexa follow-up mode). */
  private expectUntil = 0;
  private expectFrom = 0;
  private expectPeak = 0;
  private uttExpected = false;
  expect(ms: number) {
    this.expectUntil = Date.now() + ms;
    this.expectFrom = Date.now() + 300; // skip the ding itself
    this.expectPeak = 0;
    this.loudRun = 0;
    if (this.smart && !this.streaming && !this.muted && this.gate !== "held") this.startStream(); // Flux hears from the first sound
    this.onDebug("expect", { ms });
  }
  stopExpect() {
    if (this.expectUntil && !this.uttExpected) this.onDebug("expect_end", { peak: +this.expectPeak.toFixed(4), floor: +this.floor.toFixed(4) });
    this.expectUntil = 0;
  }
  private get expecting() {
    const now = Date.now();
    return now >= this.expectFrom && now < this.expectUntil;
  }
  private loudRun = 0;
  private quietRun = 0;
  private idleFrames = 0;
  private floor = 0.008;
  private uttEnergy: number[] = []; // per-frame loudness of the current utterance
  private uttPeak = 0; // how loud the current speaker is (slowly decaying peak)
  private noVoiceRun = 0; // frames since the speaker's own voice was last heard
  voicedFrames = 0; // voiced length of the last utterance (frames)
  private lastLevel = 0; // loudness of the last finished utterance
  /** How loud YOU are when you talk to Milo (learned). Quieter, farther voices are ignored in hands-free. */
  private userLevel = (() => {
    try {
      // v2: older builds could learn Milo's OWN voice as yours (too loud), so start fresh once.
      if (localStorage.getItem("milo.userLevelV") !== "2") {
        localStorage.removeItem("milo.userLevel");
        localStorage.setItem("milo.userLevelV", "2");
      }
      return Math.min(0.12, Number(localStorage.getItem("milo.userLevel") || 0));
    } catch {
      return 0;
    }
  })();

  onLevel: (level: number) => void = () => {};
  /** line: with "hearing", the number of the line being heard (W2 round 12). Each line gets its own when it starts,
   *  and its words are handed on with the same number (onUtterance / onTranscript `line`), so the app can keep what
   *  was on screen when that line began, even if the next line starts while this one is still being checked. */
  onState: (s: EarState, line?: number) => void = () => {};
  /** A line just began (every line, kept or not, before anything about it is decided): its number (W2 round 12). */
  onLineStart: (line: number) => void = () => {};
  /** 0..1 while waiting for you to finish (drives the "sending…" bar). */
  onPause: (progress: number) => void = () => {};
  /** You started talking over Milo: he should stop and listen. */
  onBargeIn: () => void = () => {};
  /** Black-box log hook: why recordings started/ended, interruptions, dropped sounds. */
  onDebug: (ev: string, data: Record<string, unknown>) => void = () => {};
  private echo = 0.01; // how loud Milo's own voice is in the mic while he talks (peak-tracked)
  private warmup = 0;
  private bargeOk = true;
  private bargeRun = 0;
  /** heardWake: this line passed the on-device "Milo" check (hands-free). */
  /** line: the number its start was reported with (onState("hearing", line)). */
  onUtterance: (wav: ArrayBuffer, pushToTalk: boolean, forced: boolean, heardWake?: boolean, line?: number) => void = () => {};
  /** Smart ears: a finished turn, already transcribed (plus the audio, for the log). heardWake and line as above. */
  onTranscript: (text: string, pushToTalk: boolean, forced: boolean, wav: ArrayBuffer, heardWake?: boolean, line?: number) => void = () => {};
  /** Hands-free: "Milo" was just heard ON this Mac. alone = only "(hey) Milo" was said: nothing goes to the cloud,
   *  the app chimes and waits for the request. Otherwise the line goes on (onUtterance / onTranscript follow). */
  onWake: (alone: boolean, fuzzy?: boolean, unproven?: boolean) => void = () => {};
  /** The unproven wake just before (a strict engine hit) was the exact name: whisper on this Mac heard it too. */
  onWakeProven: () => void = () => {};
  /** ...or whisper listened and heard no name at all: a false wake. The app closes the window it opened. */
  onWakeRefused: () => void = () => {};
  /** The engine probably heard "Milo" and the check on this Mac is running: show that he's listening (look only). */
  onMaybeName: (score: number) => void = () => {};
  /** A card is waiting for the student's own OK: even a line inside a window is checked ON this Mac for the exact
   *  wake word when it ends, so "Milo, go" can confirm it (and "go" from anyone else can't). */
  needCheck: () => boolean = () => false;
  private confirmLine = false;
  /** Hands-free: a line was dropped (never its words): why, and how loud it was next to the student's own level. */
  onDropped: (d: DropInfo) => void = () => {};
  /** Smart ears: your words so far, live, while you talk. */
  onPartial: (text: string) => void = () => {};
  private smart = false;
  private streaming = false;
  private streamIdle = 0;
  private forcing = false;
  private forcedAtFrame = 0;
  private fallbackAt = 0; // we finished a turn ourselves: ignore Flux's late copy of it

  /** Did this audio say "Milo"? Checked ON this Mac. Not set = nothing can pass the hands-free gate. */
  wakeCheck: ((wav: ArrayBuffer, cmds?: { lesson: boolean; waiting: boolean; single?: boolean; answering?: boolean; barged?: boolean; about?: string; answer?: AnswerAsk; answerOnly?: boolean } | null) => Promise<WakeResult>) | null = null;
  /** The lesson's own recent words (topic, his last lines) for judging a line said over him. Stays on this Mac. */
  lessonAbout: () => string = () => "";
  /** A line said over him during a lesson that this Mac judged to be for him: its words (read here). */
  onLessonLine: (text: string, how?: { over: boolean; sinceHim: number; hisVoice?: boolean }) => void = () => {};
  /** This line began by talking over him (hands-free). */
  private bargeLine = false;
  /** The last frames while he talks: over the bar or not (talking over him = 4 of the last 8). */
  private bargeHits: boolean[] = [];
  /** When he last finished saying a line (0 = never). */
  private spokeEndAt = 0;
  /** When the line being heard began. */
  private lineStartAt = 0;
  /** The number of the line being heard (0 = none), and the last one given out (W2 round 12). */
  private lineNo = 0;
  private lineSeq = 0;
  /** A new line begins: it gets the next number, reported at once (before any check on it), so the app can note
   *  what was on screen when the student started speaking. */
  private newLine() {
    this.lineNo = ++this.lineSeq;
    this.onLineStart(this.lineNo);
  }
  /** "He just finished" as it was when the line being heard began (L1, Dec 12). His next line can start and end
   *  while a reply is still open (mute() restamps spokeEndAt then); the open reply is still judged by the stamp it
   *  began under, so a reply begun inside the window is not dropped for it. A line that began outside the window
   *  is never let in this way (its own stamp is old or 0). */
  private lineSpokeEndAt = 0;
  /** He began to speak while this line was open (his voice may be in it). */
  private hisVoiceInLine = false;
  /** He is speaking right now (set by mute(true), cleared by mute(false) or when he is interrupted). */
  private hisTalking = false;
  /** How many lines in a row were let through with no name because they began right after he spoke. Two at most:
   *  then the name is needed again (so talk near the mic can't keep a no-name exchange going). */
  private replyChain = 0;
  /** The no-name reply just handed to the app used up one of the two (set only while onLessonLine runs). */
  private replyRefundable = false;
  /** How loud the sound was that last interrupted him, and how loud his own voice has proven to be (see
   *  selfInterrupted). */
  private bargeRms = 0;
  private echoFloor = 0;
  /** The app found that the "interruption" was his own words coming back through the mic: his voice is at least
   *  that loud here, so the bar goes above it for the rest of the session. */
  selfInterrupted() {
    if (this.bargeRms > this.echoFloor) this.echoFloor = this.bargeRms;
    this.bargeRms = 0; // (used once: a later call never raises the bar to an older, real interruption's loudness)
    this.onDebug("echo_floor", { floor: +this.echoFloor.toFixed(4) });
  }
  /** The app threw the no-name reply it was just handed away as his own echo (L1, Dec 12). Called in the same tick
   *  as onLessonLine: that line never reached the lesson, so it gives back the reply it used. Lines the app keeps
   *  still count; nothing else changes (a line said over him never used one). */
  echoed() {
    if (!this.replyRefundable) return;
    this.replyRefundable = false;
    if (this.replyChain > 0) this.replyChain--;
    this.onDebug("reply_echo", { chain: this.replyChain });
  }
  /** L3 (Dec 12, Jake, option B): "a short answer within 5 seconds after Milo asks 'Your turn' counts without
   *  'Milo'; short answers only, only right after he asks". The app calls answerAsked right before it says the check
   *  line, with the check question and the lesson's answer. Armed for his NEXT line only; the window opens when that
   *  line ends (mute(false)), only if it was played aloud (started()), and lasts 5 s from there. Any later line of
   *  his, one accepted answer, or answerAsked(null) closes it. A check line said over (a barge-in), or begun while a
   *  line of the room was still open, opens nothing. Only a line that BEGAN inside the window, not over him and with
   *  none of his voice in it, is read with the window (see finish()); the words and the window never leave this Mac
   *  to decide. */
  answerAsked(ask: AnswerAsk | null) {
    this.answerWin = null;
    this.answerLineAsk = null;
    this.answerArm = ask && typeof ask.question === "string" && typeof ask.answer === "string" ? { ask: { question: ask.question, answer: ask.answer }, at: Date.now() } : null;
  }
  /** Asked for his next line (answerAsked), until that line starts. */
  private answerArm: { ask: AnswerAsk; at: number } | null = null;
  /** The line of his now playing is the check line. */
  private answerLineAsk: AnswerAsk | null = null;
  /** ...and its audio actually started (started()): with his voice off it is on screen only, and opens nothing. */
  private answerLineAloud = false;
  /** The open answer window: from his check line's end, for ANSWER_WINDOW_MS. */
  private answerWin: { from: number; until: number; ask: AnswerAsk } | null = null;
  /** While a lesson's parts are up: listen ON this Mac for its controls too (null = only the wake word). */
  commands: () => { lesson: boolean; waiting: boolean; single?: boolean; answering?: boolean } | null = () => null;
  /** A control heard on this Mac (see isCommand): "next", "back", "repeat", "part:B", "only:B". */
  onLocalCommand: (cmd: string) => void = () => {};
  /** The app knows the student is talking to Milo right now (a follow-up, a card waiting): no gate. */
  isAddressed: () => boolean = () => false;
  /** The on-device check isn't ready yet (model still downloading): hands-free can't hear "Milo" yet. */
  onWakeUnavailable: () => void = () => {};
  /** The wake engine (main process). Not set = the whisper gate only. */
  wakeEngine: ((pcm: ArrayBuffer, at: number) => Promise<EngineReply>) | null = null;
  /** Tell the engine the audio stopped (it forgets its last second). */
  wakeEngineReset: () => void = () => {};
  /** The app can pause the engine (it no longer does for quiet hours: those only silence the chime). */
  enginePaused: () => boolean = () => false;
  /** The go-ahead window "Hey Milo" opened is open (the next line is the request): quicker end of turn. */
  afterWake: () => boolean = () => false;
  /** May the engine's silence alone drop a line (no whisper check for it)? OFF: the engine only makes waking
   *  FASTER. Every line it didn't wake on is still checked by whisper on this Mac, exactly as before the engine
   *  existed, so a voice the engine can't hear yet is never ignored. (Dec 4 2026: on voices it never trained on,
   *  the first model missed about half the names. Turn this on only once real voices show it misses almost none.) */
  engineSoleEar = false;
  private engineOk = true; // false once it failed this launch
  private engineReady = false; // its last answer was a real one (loaded and running)
  private engineFed = false; // it heard the frame before this one
  private engineSent: number[] = []; // when each unanswered frame was sent
  private slowLogged = false;
  private sampleAt = 0; // absolute sample of the next frame (the engine's clock)
  private hist: { at: number; f: Float32Array }[] = [];
  private lineCovered = false; // the engine heard this whole line (no whisper checks needed for it)
  private lineWoke = false; // this line was opened by "Milo" heard on this Mac (live words may show)
  private engineLine = false; // ...by the wake engine (the line starts at the end of the name)
  private engineSince = Infinity; // absolute sample the engine has heard everything from (Infinity: not hearing)
  private micGen = 0; // goes up on every pause, mute and mode change: answers from before it never act
  private lateLogged = false;
  private rejectedAt = -Infinity; // when whisper last disagreed with a strict hit
  private confirmP: Promise<WakeResult> | null = null;
  private verdict: Promise<boolean> | null = null; // the latest strict hit's confirmation, until it answers (outlives its line)
  private heldOn: Promise<boolean> | null = null; // the confirmation THIS held line waits on (its own hit's, or the window's)
  private engineChecks: number[] = []; // when each engine confirmation was asked (their own ration)
  private rationLogged = false;
  private lineHitAt = -1; // the engine's last hit in this line (absolute sample), if any
  secondOpinionMs = SECOND_OPINION_MS;
  private confirmAt = 0;
  private uttAfterWake = false;
  private lastPartial = "";
  /** This line was opened by "Milo" heard on this Mac. */
  get wokeLine() {
    return this.lineWoke;
  }
  /** A strict engine wake is waiting for whisper on this Mac. Anything Milo says now mutes the mic, which refuses
   *  that wake and deletes its held line: no timed or unsolicited line may start while this is true. */
  get wakePending() {
    return !!this.verdict;
  }
  /** The student is in the middle of a line meant for Milo (push-to-talk, a wake, or a follow-up). Room talk with
   *  no wake doesn't count (it would silence him in a noisy room). */
  get midLine() {
    return this.speaking && this.mode !== "off" && (this.mode === "once" || this.uttAddressed || this.lineWoke || this.gate === "held" || this.gate === "confirm");
  }
  private gate: Gate = "none";
  private uttAddressed = false; // this line began while the student was talking to Milo (no gate), or said "Milo"
  private scan: Promise<WakeResult> | null = null; // the on-device check under way (one at a time)
  private scanFrom = 0;
  private scanTo = 0;
  private scanBefore = 0; // checkedTo before the check under way (restored if that check never ran)
  private checkedTo = 0; // frames of this line already checked (or being checked)
  private checks = 0;
  private uttId = 0;
  /** Hands-free with nobody talking to Milo: the room's audio stays on this Mac. */
  private gated() {
    return this.mode === "always" && !this.expecting && !this.isAddressed();
  }
  private checkTimes: number[] = [];
  private retryAt = 0;
  /** Ask this Mac whether these frames said "Milo". Never throws; no checker = "unavailable"; over the
   *  per-minute ration = "busy" (not checked, nothing sent anywhere). */
  private ask(frames: Float32Array[], engine = false): Promise<WakeResult> {
    const check = this.wakeCheck;
    if (!check) {
      this.onWakeUnavailable();
      return Promise.resolve("unavailable");
    }
    const now = Date.now();
    if (engine) {
      // an engine hit's confirmation: its own ration (engineRationLeft)
      if (!this.engineRationLeft()) return Promise.resolve("busy");
      this.engineChecks.push(now);
      return check(encodeWav(frames, RATE), this.commands()).catch(() => "no" as const);
    }
    this.checkTimes = this.checkTimes.filter((t) => now - t < 60_000);
    if (this.checkTimes.length >= MAX_CHECKS_MIN) {
      this.onDebug("wake_check_rationed", { perMinute: MAX_CHECKS_MIN });
      return Promise.resolve("busy");
    }
    this.checkTimes.push(now);
    return check(encodeWav(frames, RATE), this.commands())
      .catch(() => "no" as const)
      .then((r) => {
        if (r === "unavailable") this.onWakeUnavailable();
        return r;
      });
  }
  /** Check the part of the line not checked yet (from ~1 s before it, so a word on the seam isn't lost). */
  private cmdSeen: { r: WakeResult; from: number; to: number } | null = null;
  private startCheck() {
    this.cmdSeen = null; // (a newer check decides)
    const id = this.uttId;
    const before = this.checkedTo;
    const from = Math.max(0, before - WAKE_OVERLAP);
    const to = this.speech.length;
    this.checkedTo = to;
    this.scanFrom = from;
    this.scanTo = to;
    this.scanBefore = before;
    this.checks++;
    const p: Promise<WakeResult> = this.ask(this.speech.slice(from, to)).then((r) => {
      if (id !== this.uttId) return r; // the line already ended: finish() reads the answer itself
      this.scan = null;
      if (r === "busy") {
        // not actually checked: that audio is still unchecked (a later check, or the last one, covers it)
        this.checkedTo = before;
        this.retryAt = this.speech.length + PAUSE_CHECK * 3;
      } else if (isWoke(r) && this.gate === "pending") this.wokeMidLine(r, from, to);
      // A lesson control heard while the line is still going (its closing quiet isn't over yet): kept for the
      // end of the line, which decides whether it was the WHOLE line. (Dec 7, Jake: "go back" was heard by this
      // check three times and forgotten each time, because the answer came before the line ended.)
      else if (isCommand(r)) this.cmdSeen = { r, from, to };
      return r;
    });
    this.scan = p;
  }
  /** "Milo" heard while the line is still going. */
  private wokeMidLine(r: WakeResult, from: number, to: number) {
    if (this.mode === "off" || this.muted) return;
    if (r === "woke_alone" || r === "woke_fuzzy") {
      const fuzzy = r === "woke_fuzzy";
      // That window was only "(hey) Milo" (or a mishearing of just that): he wakes. It is never sent anywhere,
      // and neither is anything said before it.
      if (this.speech.length - to <= this.quietRun + 1) {
        // ...and quiet ever since: that's the whole line. Wake now, don't wait out the pause.
        const seconds = +((this.speech.length * FRAME) / RATE).toFixed(2);
        this.resetUtterance();
        this.bargeLine = false;
        this.onDebug("end", { reason: "wake_only", seconds, mode: this.mode });
        this.onState("waiting");
        this.onWake(true, fuzzy);
        return;
      }
      // ...and they kept talking.
      this.onWake(true, fuzzy);
      // A mishearing ("My low... score was a 40") is only a guess: the rest of THIS line is thrown away here.
      // The exact name: the rest is the request, but only if the app really opened its window for it.
      if (fuzzy || !this.isAddressed()) {
        this.gate = "discard";
        return;
      }
      this.mark("name_confirmed"); // (whisper on this Mac heard the exact name: the mark the presence report waits for)
      this.speech = this.speech.slice(to);
      this.gate = "none";
      this.uttAddressed = true;
      this.lineWoke = true; // (the whisper gate's wake counts like the engine's: live words may show)
      this.onState("hearing", this.lineNo);
    } else {
      // "Milo" with a request: the line goes on from the window that heard it (or, if the engine also hit inside that
      // window, from its hit). Earlier audio is let go here.
      // Dec 7, Jake's run: the name inside a sentence was confirmed here with no mark, so the report counted
      // the sound that followed as "sent early" (6 times). It was not early: this IS the confirmation.
      this.mark("name_confirmed");
      this.speech = this.fromName(this.speech, this.sampleAt - this.speech.length * FRAME, from, to, this.lineHitAt);
      this.gate = "open";
      this.uttAddressed = true;
      this.lineWoke = true;
      this.onWake(false);
    }
    // From here the line may stream (live words, and Flux hears when you're done).
    if (this.smart && !this.streaming && !this.muted) {
      this.startStream();
      this.send(this.speech);
    }
  }

  /** Turn smart ears (Deepgram Flux) on or off. Off = the built-in pause detection. */
  setSmart(on: boolean) {
    this.smart = on;
    if (!on) this.stopStream();
    this.onDebug("smart_ears", { on });
  }
  get isSmart() {
    return this.smart;
  }

  // Timing marks for the log (npm run presence): when the name was heard, confirmed on this Mac, when the live
  // words connection opened, and when the first word showed. Labels and milliseconds only, never words.
  private nameAt = 0;
  private wordMarked = false;
  private mark(ev: "name_heard" | "name_confirmed" | "stream_open" | "first_word" | "audio_out") {
    const now = performance.now();
    if (ev === "name_heard") this.nameAt = now;
    if (ev === "name_confirmed") this.replyChain = 0; // (the name again: the no-name allowance starts over)
    // (ms = since the name was heard; left out on a line with no name, such as a follow-up)
    this.onDebug(ev, this.nameAt && now - this.nameAt < 15_000 ? { ms: Math.round(now - this.nameAt) } : {});
    if (ev === "first_word") this.nameAt = 0;
  }
  // ---- the live-words connection, got ready early ---------------------------------------------------------
  // Dec 7, Jake's Mac: the name is confirmed in about 0.5 s, then the connection takes 0.25 s to open and the first
  // word another 0.6 s: 1.3 to 1.8 s in all. So the connection is OPENED the moment his name is probably heard.
  // NOTHING is sent on it: audio leaves only through send(), and send() needs `streaming`, which only a confirmed
  // wake sets (startStream). Not confirmed: it is closed, at once on a "no", and after EARLY_OPEN_MS whatever
  // happens. At most EARLY_OPEN_MAX_MIN a minute, so a room of sound-alikes can't keep a connection open.
  // (Jake's decision, Dec 7. Before it, no connection was opened until the name was confirmed.)
  private early: { at: number; timer: ReturnType<typeof setTimeout> } | null = null;
  private earlyTimes: number[] = [];
  private audioMarked = false;
  private openEarly() {
    if (!this.smart || this.streaming || this.early || this.muted || this.mode !== "always") return;
    const now = Date.now();
    this.earlyTimes = this.earlyTimes.filter((t) => now - t < 60_000);
    if (this.earlyTimes.length >= EARLY_OPEN_MAX_MIN) return;
    this.earlyTimes.push(now);
    this.onDebug("stream_early", {});
    void window.milo.fluxOpen().catch(() => false);
    this.early = { at: now, timer: setTimeout(() => this.earlyTimeUp(), EARLY_OPEN_MS) };
  }
  private earlyTimeUp() {
    const e = this.early;
    if (!e) return;
    // confirmed, and his go-ahead window is open (they are about to speak): it may wait a little longer, still silent
    if (!this.streaming && this.isAddressed() && Date.now() - e.at < EARLY_KEEP_MS) return void (e.timer = setTimeout(() => this.earlyTimeUp(), EARLY_KEEP_MS - (Date.now() - e.at) + 20));
    this.closeEarly("time_up");
  }
  /** The connection that was got ready is not needed (the name was not confirmed, the mic was muted or turned
   *  off, time is up): closed. A stream in use is never touched here. */
  private closeEarly(why: string) {
    const e = this.early;
    if (!e) return;
    clearTimeout(e.timer);
    this.early = null;
    if (this.streaming) return;
    window.milo.fluxClose();
    this.onDebug("stream_early_closed", { why });
  }
  private startStream() {
    if (this.streaming || !this.smart) return;
    if (this.early) {
      clearTimeout(this.early.timer); // the confirmed wake takes over the connection that was got ready
      this.early = null;
    }
    this.streaming = true;
    this.streamIdle = 0;
    this.wordMarked = false;
    this.audioMarked = false;
    window.milo.fluxOpen().then((ok) => {
      if (ok && this.streaming) this.mark("stream_open");
      if (!ok && this.streaming) {
        this.onDebug("flux_open_failed", {});
        this.streaming = false; // the built-in pause detection takes over for this one
        this.quietRun = 0;
        this.noVoiceRun = 0;
      }
    });
  }
  private stopStream() {
    if (!this.streaming) return;
    this.streaming = false;
    window.milo.fluxClose();
  }
  private send(frames: Float32Array[]) {
    if (!this.streaming) return;
    if (!this.audioMarked && frames.length) {
      this.audioMarked = true;
      this.mark("audio_out"); // the first sound to leave this Mac for this line (npm run presence checks it comes after the confirm)
    }
    for (const f of frames) {
      const pcm = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) {
        const x = Math.max(-1, Math.min(1, f[i]));
        pcm[i] = x < 0 ? x * 0x8000 : x * 0x7fff;
      }
      window.milo.fluxAudio(pcm.buffer);
    }
  }

  /** Events from Deepgram Flux (forwarded by the app). */
  handleFlux(ev: MiloFluxEvent) {
    switch (ev.type) {
      case "start":
        if (!this.muted && !this.speaking && this.streaming && this.gated()) {
          this.stopStream(); // the follow-up window is over: the room never streams
          break;
        }
        if (!this.muted && !this.speaking && this.streaming) {
          this.uttAddressed = true;
          this.confirmLine = this.mode === "always" && this.needCheck(); // (as for a line the mic starts itself)
          this.newLine();
          this.speaking = true;
          this.speech = [...this.ring];
          this.ring = [];
          this.quietRun = 0;
          this.onState("hearing", this.lineNo);
        }
        break;
      case "update":
        this.lastPartial = ev.text;
        if (!this.muted && !this.wordMarked && ev.text.trim()) {
          this.wordMarked = true;
          this.mark("first_word");
        }
        if (!this.muted) this.onPartial(ev.text);
        break;
      case "end":
        if (Date.now() - this.fallbackAt < 4000) break;
        // Flux can only end a line that streamed. A line still held for a check on this Mac (pending, confirm, held)
        // never takes a late "end" from an earlier stream: that line is decided here.
        if (this.speaking && !this.uttAddressed) break;
        this.finishSmart(ev.text, this.pttSend);
        break;
      case "error":
        if (ev.text === "key") this.setSmart(false);
      // falls through
      case "closed":
        if (this.streaming) {
          this.streaming = false;
          // Stream dropped mid-sentence (Deepgram hiccup): DON'T cut you off. Keep recording with the
          // built-in pause detection and transcribe the whole thing when you actually stop.
          if (this.speaking) {
            this.quietRun = 0;
            this.noVoiceRun = 0;
            this.onDebug("flux_dropped_keep_listening", { seconds: +((this.speech.length * FRAME) / RATE).toFixed(2) });
          }
        }
        break;
    }
  }

  private pttSend = false; // you pressed the talk key again = "send it now"
  private finishSmart(text: string, forced: boolean) {
    const ptt = this.pushToTalk; // (a mic Milo reopened himself is "once" too, but never push-to-talk: W2 round 9)
    this.claimed = false; // (a claim is for one line: W2 round 10)
    this.forcing = false;
    this.pttSend = false;
    const frames = this.speech;
    const energy = this.uttEnergy.filter((e) => e > 0.011).sort((a, b) => a - b);
    const seconds = +((frames.length * FRAME) / RATE).toFixed(2);
    const woke = this.gate === "open"; // "Milo" was heard on this Mac earlier in this line
    const discarded = this.gate === "discard";
    const confirm = this.confirmLine;
    this.confirmLine = false;
    const line = this.lineNo; // (this line's number, from its start: it goes out with its words, W2 round 12)
    this.lineNo = 0;
    this.resetUtterance();
    this.streamIdle = 0; // keep the stream open a bit: you might keep going
    const voiced = energy.length;
    const level = voiced ? energy[Math.floor(voiced * 0.7)] : 0;
    this.voicedFrames = Math.max(voiced, Math.round((text.split(/\s+/).length * 0.35 * RATE) / FRAME));
    this.lastLevel = level;
    // (a line that said "Milo" is never "too quiet": the wake word outranks the loudness guess)
    const tooFar = !woke && !this.uttExpected && this.mode === "always" && this.userLevel > 0 && voiced > 0 && level < this.userLevel * 0.45;
    this.uttExpected = false;
    this.onDebug("end", { reason: forced ? "flux_forced" : "flux_end_of_turn", seconds, level: +level.toFixed(4), userLevel: +this.userLevel.toFixed(4), mode: this.mode, chars: text.length }); // never the words: the app logs them once it knows they were for Milo
    if (discarded) {
      // what came after a refused or misheard wake: gone, here (a late copy from the cloud included)
      this.onDebug("dropped", { why: "after_name", seconds });
      this.onState("waiting");
      this.onDropped({ why: "after_name", level, userLevel: this.userLevel, gated: false });
      return;
    }
    if (!text.trim() || tooFar) {
      this.onDebug("dropped", { why: !text.trim() ? "no_words" : "too_quiet_not_you", seconds });
      this.onState("waiting");
      this.onDropped({ why: !text.trim() ? "no_words" : "too_quiet_not_you", level, userLevel: this.userLevel, gated: false });
      return;
    }
    const once = this.mode === "once";
    if (once) this.idleFrames = Math.max(0, ONCE_TIMEOUT - FOLLOW_FRAMES);
    this.onState("waiting");
    if (confirm && !woke) {
      // a card is waiting for the student's OK: was the exact wake word in this line? (asked on this Mac; the wake
      // engine's own opinion is never enough for this)
      void this.ask(frames).then((r) => {
        if (this.mode !== "off") this.onTranscript(text.trim(), ptt, forced, encodeWav(frames, RATE), r === "woke" || r === "woke_alone", line);
      });
      return;
    }
    this.onTranscript(text.trim(), ptt, forced, encodeWav(frames, RATE), woke, line);
    this.capTalk(); // (after the line is handed over: it was said on an open mic)
  }

  /** Get the on-device name check ready (it re-checks its model once per launch, which takes seconds). */
  prepareCheck: (() => void) | null = null;
  /** The mic is open in "once" mode because Milo reopened it himself (after "Your turn", after a graded answer, after
   *  his give-up line), not because the student pressed it (W2 round 9): what it hears is not push-to-talk. */
  private autoOnce = false;
  private pressedAt = 0; // when this turn of the mic began
  /** its minute was up: it isn't opened again for them until they press it or say "Milo" */
  timeUp = false;
  /** The room keeps talking after the request: a press is for one request, not for the whole evening. */
  private capTalk() {
    if (this.mode !== "once" || Date.now() - this.pressedAt <= TALK_MAX_MS) return;
    this.timeUp = true;
    this.onDebug("talk_time_up", { seconds: Math.round((Date.now() - this.pressedAt) / 1000) });
    void this.setMode("off");
    this.onState("timeout"); // ("off" comes last, once the mic is let go)
  }
  /** The student pressed the mic for this turn (claim()). An auto reopen never takes that back (W2 round 10): it
   *  lasts until the next line ends, or the mic goes off, or the once-timeout (7 s) after the press passes with no
   *  line begun (W2 round 11: a press is never a standing pass for the room's later lines). */
  private claimed = false;
  private claimTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the ears report as push-to-talk: "once" mode the student opened (button, hotkey, click) or claimed. */
  private get pushToTalk(): boolean {
    return this.mode === "once" && (!this.autoOnce || this.claimed);
  }
  /** The student pressed the mic while it was open: what it hears next is theirs (push-to-talk), even if Milo
   *  reopens it himself before that line ends. Only an open ("once") mic can be claimed. */
  claim() {
    if (this.mode !== "once") return;
    this.autoOnce = false;
    this.claimed = true;
    this.pressedAt = Date.now();
    if (this.claimTimer) clearTimeout(this.claimTimer);
    // 7 s after the press it is gone, except that a line already under way keeps it to that line's end (only that
    // line: every line's end, kept or dropped, resets the utterance and so moves uttId on)
    const expire = (line: number) => {
      if (this.speaking && this.uttId === line) return void (this.claimTimer = setTimeout(() => expire(line), 250));
      this.claimTimer = null;
      this.claimed = false;
    };
    this.claimTimer = setTimeout(() => expire(this.uttId), ONCE_TIMEOUT_MS);
  }
  /** opts.auto: Milo opened it himself ("once" only). With no flag, or { auto: false }, it is the student's. The last
   *  open wins, except that an auto reopen keeps a claim the student made for this turn. */
  async setMode(mode: EarMode, opts: { auto?: boolean } = {}) {
    this.mode = mode;
    this.autoOnce = mode === "once" && !!opts.auto;
    if (mode === "once") this.pressedAt = Date.now();
    if (mode !== "once") this.claimed = false; // (the mic off, or hands-free: no claim carries over)
    // Hands-free on: start that now, not at the first "Milo" (Dec 6: a 0.998 "Hey Milo" 8 s after launch was
    // refused because the check wasn't ready yet; with no check nothing may be sent, so he just didn't answer).
    if (mode === "always") this.prepareCheck?.();
    if (mode !== "always") this.closeEarly("mode");
    this.resetUtterance();
    this.idleFrames = 0;
    // the engine starts over: a gap in its clock, so no second of old audio is joined to new audio
    this.sampleAt += RATE;
    this.hist = [];
    this.pauseEngine();
    if (mode === "off") {
      this.stopStream();
      await this.close(); // fully let go of the mic (a quit waits for this, so the audio isn't torn down mid-flight)
      if (this.mode !== "off") return; // turned back on while the mic was closing: that call owns the state now
      this.onLevel(0); // a closed mic is silent: never leave the last loud reading behind
      this.onState("off");
      return;
    }
    await this.open();
    this.onState("waiting");
  }

  private deaf = false;
  /** Home base is recording an answer for Write Like Me, which never leaves this Mac: until that ends, nothing the mic
   *  brings is looked at here, in any mode, not even for "Milo". A line half heard, or streaming, is dropped now. */
  setDeaf(on: boolean) {
    if (this.deaf === on) return;
    this.deaf = on;
    if (on && this.mode === "once") void this.setMode("off"); // a follow-up window never waits behind a recording
    this.closeEarly("deaf");
    this.stopStream();
    this.resetUtterance();
    this.sampleAt += RATE;
    this.hist = [];
    this.pauseEngine();
  }

  /** Ignore the mic while Milo is talking so he doesn't hear himself.
   *  The first ~0.8s of each line only measures how loud his own voice is in the mic; after that,
   *  you have to be clearly louder than him to interrupt. allowBargeIn=false turns interrupting off for this line. */
  mute(on: boolean, allowBargeIn = true) {
    // (Review, Dec 9: he started talking while a line was already open. His voice is going into that line, so the
    // app must check it for his own words however long after his last line it began.)
    // (Third review: that line can end at his first pause while he keeps talking, and the NEXT line is then only
    // his voice. So "he is talking" is kept on its own, set before the early return, and every line that starts
    // or ends while it is true carries the mark. When it clears, "he just finished" is stamped as usual.)
    const wasTalking = this.hisTalking;
    this.hisTalking = on;
    if (on && this.speaking) this.hisVoiceInLine = true;
    // (L3: a line of his starts. It closes any answer window; it is the check line only if it was armed just now,
    // and only if no line of the room is open as it starts.)
    if (on) {
      const arm = this.answerArm;
      this.answerArm = null;
      this.answerWin = null;
      this.answerLineAsk = arm && !this.speaking && Date.now() - arm.at <= ANSWER_ARM_MS ? arm.ask : null;
      this.answerLineAloud = false;
    }
    if (!on && wasTalking && !this.muted) this.spokeEndAt = this.commands() ? Date.now() : 0;
    if (on && this.speaking) return; // already listening to you (you talked over Milo): don't cut that off
    // One line of his is over: how close did anyone come to interrupting it? Loudness numbers only. (Dec 7, Jake:
    // "I was not able to interrupt him", and the log could not say why: a try that fell short left no trace.)
    if (!on && this.muted && this.bargeSeen.frames > 0 && this.bargeSeen.over > 0)
      this.onDebug("barge_missed", { frames: this.bargeSeen.frames, over: this.bargeSeen.over, run: this.bargeSeen.run, need: BARGE_HITS, of: BARGE_WINDOW, peak: +this.bargeSeen.peak.toFixed(4), thresh: +this.bargeSeen.thresh.toFixed(4), echo: +this.echo.toFixed(4), userLevel: +this.userLevel.toFixed(4) });
    this.bargeSeen = { frames: 0, over: 0, run: 0, peak: 0, thresh: 0 };
    this.bargeHits = [];
    // (he just finished a line, and a lesson with parts is open: only then is "right after he spoke" a thing)
    if (!on && this.muted) this.spokeEndAt = this.commands() ? Date.now() : 0;
    // (L3: his check line ended as said, not talked over, with a lesson up: the answer window opens now)
    // (round 2: and only if it was said aloud: his voice setting off, or no audio played, means he did not "ask")
    if (!on && this.muted && this.answerLineAsk && this.answerLineAloud && this.spokeEndAt) {
      this.answerWin = { from: this.spokeEndAt, until: this.spokeEndAt + ANSWER_WINDOW_MS, ask: this.answerLineAsk };
      this.onDebug("answer_window", { open: true, ms: ANSWER_WINDOW_MS });
    }
    if (!on) this.answerLineAsk = null;
    this.muted = on;
    if (on) this.closeEarly("muted");
    this.bargeRun = 0;
    this.bargeOk = allowBargeIn;
    if (on) {
      this.pauseEngine(); // (an answer still on its way from before he spoke never acts)
      this.stopStream();
      this.echo = 0.01;
      this.warmup = 1e9; // no interrupting until his voice actually starts (see started())
      this.resetUtterance();
    }
  }
  /** Milo's audio just started playing: measure his loudness for a moment, then allow interrupting. */
  started() {
    if (this.muted) this.warmup = WARMUP_FRAMES;
    if (this.muted && this.answerLineAsk) this.answerLineAloud = true; // (L3: the check line is playing aloud)
  }
  /** While he talks: frames heard, frames loud enough to count toward interrupting, the longest run of them. */
  private bargeSeen = { frames: 0, over: 0, run: 0, peak: 0, thresh: 0 };
  /** True right after you interrupted Milo (so the app can check it wasn't just his own voice). */
  bargedAt = 0;

  private opening: Promise<void> | null = null;
  private async open() {
    if (this.stream) return;
    // Two quick setMode calls used to open the mic TWICE, so every frame was processed (and streamed) twice.
    if (!this.opening) this.opening = this.openOnce().finally(() => (this.opening = null));
    return this.opening;
  }
  private async openOnce() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new AudioContext({ sampleRate: RATE });
    const src = this.ctx.createMediaStreamSource(this.stream);
    // Channel 0: raw mic. Channel 1: the same audio through a human-voice band filter.
    const hp = this.ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 300;
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3400;
    const merge = this.ctx.createChannelMerger(2);
    src.connect(merge, 0, 0);
    src.connect(hp).connect(lp).connect(merge, 0, 1);
    this.proc = this.ctx.createScriptProcessor(FRAME, 2, 1);
    this.proc.onaudioprocess = (e) => this.frame(e.inputBuffer.getChannelData(0), e.inputBuffer.getChannelData(1));
    merge.connect(this.proc);
    this.proc.connect(this.ctx.destination); // outputs silence; needed to keep the processor running
  }

  private async close() {
    const ctx = this.ctx;
    this.proc?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.proc = null;
    this.stream = null;
    this.ctx = null;
    // wait for the audio engine to stop (capped: closing the mic never hangs anything)
    if (!ctx) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([ctx.close().catch(() => {}), new Promise((r) => (t = setTimeout(r, 500)))]);
    clearTimeout(t);
  }

  /** Call when an utterance turned out to be the student talking to Milo, so he learns their voice level. */
  learnVoice() {
    if (!this.lastLevel) return;
    const lvl = Math.min(0.12, this.lastLevel); // cap so one loud moment can't make him deaf to normal talking
    this.userLevel = this.userLevel ? this.userLevel * 0.7 + lvl * 0.3 : lvl;
    try {
      localStorage.setItem("milo.userLevel", String(this.userLevel));
    } catch {
      /* ignore */
    }
  }

  /** Push-to-talk: "I'm done talking", send what we have now. */
  flush() {
    if (this.speaking && this.streaming) {
      this.forcing = true;
      this.pttSend = true;
      this.forcedAtFrame = this.speech.length;
      window.milo.fluxForce(); // Flux ends the turn on what it has and sends the words back
    } else if (this.speaking && this.speech.length > 4) this.finish(true, "push_to_talk_send");
    else if (this.mode === "once") this.setMode("off");
  }

  private resetUtterance() {
    this.uttId++; // a wake check still running belongs to the old line
    this.lineNo = 0; // (and so does its number: the next line gets a new one when it starts)
    this.bargeLine = false; // (a line given up any other way never leaves the next one marked as an interruption)
    this.hisVoiceInLine = false; // (nor marked as having his voice in it)
    this.gate = "none";
    this.lineCovered = false;
    this.lineWoke = false;
    this.engineLine = false;
    this.confirmP = null;
    this.lineHitAt = -1;
    this.heldOn = null;
    this.uttAfterWake = false;
    this.lastPartial = "";
    this.scan = null;
    this.cmdSeen = null;
    this.scanFrom = 0;
    this.scanTo = 0;
    this.scanBefore = 0;
    this.checkedTo = 0;
    this.checks = 0;
    this.retryAt = 0;
    this.forcing = false;
    this.noVoiceRun = 0;
    this.onPause(0);
    this.uttPeak = 0;
    this.uttEnergy = [];
    this.speech = [];
    this.speaking = false;
    this.loudRun = 0;
    this.quietRun = 0;
  }

  // ---------- the wake engine ----------
  /** The engine should hear this frame: hands-free, mic open, Milo not talking, not paused, and it hasn't failed. */
  private engineOn() {
    return !!this.wakeEngine && this.engineOk && this.mode === "always" && !this.muted && !this.enginePaused();
  }
  /** The engine is hearing everything right now (so the whisper checks can be skipped). */
  private engineCovering() {
    return this.engineOn() && this.engineReady && this.engineFed;
  }
  /** The engine stops hearing (mic off, muted, quiet hours, hands-free off, a mode change): it forgets its last
   *  second, and whatever it still answers about audio from before this moment never acts. */
  private pauseEngine() {
    this.micGen++;
    this.dropUnconfirmed();
    this.engineSince = Infinity;
    if (!this.engineFed) return;
    this.engineFed = false;
    this.engineReady = false;
    this.engineSent = [];
    this.wakeEngineReset();
  }
  /** Every pause (quiet hours, mute, mic off, mode change, auto-pause, push-to-talk, quit) comes through here: a
   *  strict wake still waiting for whisper is NOT confirmed. Its window closes (the app relaxes him), its held audio is
   *  deleted, the 30 s hold starts, and the check still running can't hold or decide a later line. Fail closed. */
  private dropUnconfirmed() {
    this.closeEarly("paused");
    if (!this.verdict) return;
    this.verdict = null;
    this.rejectedAt = Date.now();
    if (this.speaking && this.gate === "held") this.gate = "discard";
    this.onDebug("wake_unconfirmed_paused", {}); // a label only
    this.onWakeRefused();
  }
  /** ...and has been since before this line's first frame (it needs its full second of sound before the name:
   *  a line that began while it was still starting up is checked by whisper as well). */
  private engineCovers(lineStart: number) {
    return this.engineSoleEar && this.engineCovering() && this.engineSince <= lineStart;
  }
  private engineFrame(data: Float32Array, at: number) {
    if (!this.engineOn()) {
      if (this.engineFed) this.pauseEngine();
      return;
    }
    const now = Date.now();
    if (this.engineSent.length && now - this.engineSent[0] > ENGINE_LATE_MS) {
      // behind (the main process was busy, or it hangs): the whisper gate covers until it answers again
      this.engineSent = [];
      this.engineReady = false;
      this.lineCovered = false;
      this.engineSince = Infinity;
      if (!this.slowLogged) this.onDebug("wake_engine_slow", {});
      this.slowLogged = true;
    }
    if (!this.engineFed) this.engineReady = false; // (a fresh start: covered again once it answers)
    this.engineFed = true;
    this.engineSent.push(now);
    const send = this.wakeEngine!;
    const gen = this.micGen;
    send(data.buffer as ArrayBuffer, at).then(
      (r) => this.onEngine(r, gen, at),
      () => this.engineFailed("error"),
    );
  }
  /** Off for the rest of this launch: the whisper gate takes over. Logged once, a label only. */
  private engineFailed(why: string) {
    if (!this.engineOk) return;
    this.engineOk = false;
    this.engineReady = false;
    this.engineFed = false;
    this.engineSent = [];
    this.lineCovered = false;
    this.engineSince = Infinity;
    this.onDebug("wake_engine_fallback", { why });
  }
  private onEngine(r: EngineReply, gen: number, sentAt: number) {
    if (!this.engineOk) return;
    if (!r || !r.ok) {
      if (r?.why === "failed") return this.engineFailed("failed");
      if (gen !== this.micGen) return;
      this.engineSent.shift();
      this.engineReady = false; // still loading: the whisper gate meanwhile
      this.lineCovered = false;
      this.engineSince = Infinity;
      return;
    }
    if (gen !== this.micGen) return; // from before a pause, a mute or a mode change: it never acts
    this.engineSent.shift(); // (after a slow spell the list was cleared: an extra shift is harmless)
    this.engineReady = true;
    if (this.engineSince === Infinity) this.engineSince = sentAt; // it has heard everything from this frame on
    const h = r.hit;
    if (!h || this.mode !== "always" || this.muted || !this.engineOn()) return;
    const lagMs = Math.round(((this.sampleAt - (h.firedAt ?? h.at)) / RATE) * 1000);
    if (lagMs > ENGINE_LATE_MS) {
      // an answer seconds late is about a moment that has passed: he doesn't wake out of nowhere (whisper covered it)
      if (!this.lateLogged) this.onDebug("wake_engine_late", { lagMs });
      this.lateLogged = true;
      return;
    }
    const held = h.kind === "strict" && Date.now() - this.rejectedAt < REJECT_HOLD_MS;
    this.onDebug("wake_engine", { kind: h.kind, score: h.score, lagMs, ...(held ? { held: true } : {}) }); // never words
    if (!(this.speaking && this.uttAddressed)) this.mark("name_heard");
    if (this.speaking) this.lineHitAt = h.at; // (the whisper gate's own wake can cut there too: wokeMidLine)
    if (this.speaking && this.uttAddressed) return; // already a line for Milo (its own checks decide what it may do)
    if (this.speaking && this.gate !== "pending" && this.gate !== "none") return; // this line is decided (or being checked)
    // Every engine wake must be confirmed by whisper on this Mac. Nothing to confirm with, or the confirmations of
    // the last minute used up: no wake from the engine (the whisper gate still hears the line: never deaf).
    if (!this.wakeCheck) return this.onWakeUnavailable();
    if (!this.engineRationLeft()) {
      if (!this.rationLogged) this.onDebug("wake_engine_rationed", { perMinute: MAX_ENGINE_CONFIRMS_MIN });
      this.rationLogged = true;
      return;
    }
    if (!this.speaking) this.openLineAt(h.at);
    this.lineHitAt = h.at;
    if (h.kind === "strict" ? !held : h.score >= MAYBE_NAME) this.openEarly(); // (the connection only; see openEarly)
    if (h.kind === "strict" && !held) this.holdWake(h.at, h.firedAt ?? h.at);
    else {
      // Probably his name (Dec 7: Jake's "Hey Milo" scored 0.78 to 0.97, under the 0.98 bar, so for the 2.3 s the
      // check takes he looked deaf). He LOOKS like he's listening at once; nothing is sent, nothing chimes, and if the
      // check says no he relaxes. Only the look changes; the gate is exactly as before.
      if (h.score >= MAYBE_NAME) this.onMaybeName(h.score);
      this.engineConfirm(h.at, h.firedAt ?? h.at);
    }
  }
  /** The engine's own confirmations (strict and unsure hits) left this minute: a ration of their own, so the
   *  whisper gate's checks in a long lecture never starve a real "Milo", and a room full of sound-alikes can't keep
   *  whisper busy on the engine's behalf. */
  private engineRationLeft() {
    const now = Date.now();
    this.engineChecks = this.engineChecks.filter((t) => now - t < 60_000);
    return this.engineChecks.length < MAX_ENGINE_CONFIRMS_MIN;
  }
  /** The name was heard before the mic thought anyone was talking (a soft "Milo"): the line starts at the hit. */
  private openLineAt(at: number) {
    this.resetUtterance();
    // (Review, Dec 8: this start left the stamp alone, so a line opened here minutes later still carried an old
    // line's start time and counted as "within 20 s of him finishing".)
    this.lineStartAt = Date.now();
    this.newLine();
    this.lineSpokeEndAt = this.spokeEndAt;
    if (this.hisTalking) this.hisVoiceInLine = true;
    this.speaking = true;
    this.uttExpected = false;
    this.speech = this.hist.filter((x) => x.at + FRAME > at).map((x) => x.f);
    this.ring = [];
    this.uttAddressed = false;
    this.gate = "pending";
    this.lineCovered = this.engineCovers(this.sampleAt - this.speech.length * FRAME);
    this.onDebug("start", { mode: this.mode, reason: "wake_engine" });
  }
  /** Index in this.speech of the frame holding absolute sample `at` (the line runs up to the frame just heard). */
  private frameAt(at: number) {
    const start = this.sampleAt - this.speech.length * FRAME;
    return Math.max(0, Math.min(this.speech.length, Math.floor((at - start) / FRAME)));
  }
  /** The line from the hit on: earlier frames dropped, and in the frame that holds the hit the samples before it
   *  blanked. Everything said before the name stays on this Mac. */
  private cutToHit(at: number) {
    const start = this.sampleAt - this.speech.length * FRAME;
    this.speech = fromSample(this.speech, start, at);
    this.uttEnergy = this.speech.length ? this.uttEnergy.slice(-this.speech.length) : [];
  }
  /** A confirmed wake (an unsure hit whisper on this Mac heard as the exact name): he wakes and the line streams
   *  from the hit. */
  private engineWake(at: number) {
    this.mark("name_confirmed");
    this.cutToHit(at);
    this.gate = "open";
    this.uttAddressed = true;
    this.lineWoke = true;
    this.engineLine = true;
    this.uttAfterWake = true;
    this.quietRun = 0;
    this.noVoiceRun = 0;
    this.onWake(true, false);
    this.onState("hearing", this.lineNo);
    if (this.smart && !this.streaming && !this.muted) {
      this.startStream();
      this.send(this.speech);
    }
  }
  /** A strict hit: he chimes and listens AT ONCE, but the audio from the hit on is HELD here, on this Mac (gate
   *  "held"): no stream, no words on screen, nothing sent. Whisper on this Mac hears the name (the 2 s up to the
   *  hit); only if it hears the exact name within SECOND_OPINION_MS does the held audio go on (released). Anything
   *  else (no, a mishearing, busy, rationed, missing, an error, too late): the held audio is deleted, he relaxes,
   *  and only a label is logged. Nothing ever leaves the Mac on an unconfirmed wake. The buffer is bounded by the
   *  line cap (MAX_FRAMES_HF) and goes with the line (mute, mic off, mode change, quit: resetUtterance). */
  private holdWake(at: number, firedAt: number) {
    this.cutToHit(at);
    this.stopStream();
    this.gate = "held";
    this.uttAddressed = false;
    this.lineWoke = false;
    this.engineLine = true;
    this.uttAfterWake = true;
    this.quietRun = 0;
    this.noVoiceRun = 0;
    this.onWake(true, false, true);
    this.onState("hearing", this.lineNo);
    this.confirmStrict(at, firedAt);
  }
  /** Whisper on this Mac, with a firm time limit. true = it heard the exact name in time. (never throws) */
  private confirmWithin(clip: Float32Array[]): Promise<WakeResult | "late"> {
    let t: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      this.ask(clip, true).catch(() => "no" as const),
      new Promise<"late">((res) => (t = setTimeout(() => res("late"), this.secondOpinionMs))),
    ]).then((r) => {
      clearTimeout(t);
      return r;
    });
  }
  private confirmStrict(at: number, firedAt: number) {
    const clip = this.hist.filter((x) => x.at + FRAME > at - CONFIRM_BACK && x.at < firedAt).map((x) => x.f);
    const gen = this.micGen;
    const v: Promise<boolean> = this.confirmWithin(clip).then((r) => {
      const latest = this.verdict === v;
      if (latest) this.verdict = null;
      this.onDebug("wake_engine_second", { whisper: r }); // a label, never words
      const ok = (r === "woke" || r === "woke_alone") && gen === this.micGen && this.mode === "always" && !this.muted;
      if (r !== "woke" && r !== "woke_alone") this.rejectedAt = Date.now(); // every kind of non-confirmation: 30 s hold
      if (gen !== this.micGen) return false; // paused, muted or switched since: that line is already gone
      // only the line that waits on THIS check (this hit's own, or one said in its window) is released or deleted
      const mine = this.speaking && this.gate === "held" && this.heldOn === v;
      if (ok) {
        if (latest) this.onWakeProven(); // (a newer hit's window is that hit's to prove or refuse)
        if (mine) this.releaseHeld();
      } else {
        if (mine) this.gate = "discard"; // deleted here; finish() drops it
        if (latest) this.onWakeRefused();
        if (latest) this.closeEarly("not_confirmed");
      }
      return ok;
    });
    this.verdict = v;
    this.heldOn = v;
  }
  /** Whisper heard the exact name: the held line goes on (the buffer first, then live). A line said in the go-ahead
   *  window is the request (not itself "Milo"); the line the hit opened carries the name. */
  private releaseHeld() {
    this.mark("name_confirmed");
    this.gate = this.engineLine ? "open" : "none";
    this.uttAddressed = true;
    this.lineWoke = true;
    if (this.smart && !this.streaming && !this.muted) {
      this.startStream();
      this.send(this.speech);
    }
  }
  /** Unsure: the whisper check on this Mac hears the 2 s up to the hit first. Meanwhile the line is held here. */
  private engineConfirm(at: number, firedAt: number) {
    const clip = this.hist.filter((x) => x.at + FRAME > at - CONFIRM_BACK && x.at < firedAt).map((x) => x.f); // (all of the name)
    const id = this.uttId;
    this.gate = "confirm";
    this.confirmAt = at;
    this.confirmP = this.confirmWithin(clip).then((r) => {
      const res: WakeResult = r === "late" ? "busy" : r;
      if (id !== this.uttId || this.gate !== "confirm") return res; // the line ended: finish() reads the answer
      if (this.mode === "off" || this.muted) return res;
      if (res === "woke" || res === "woke_alone") this.engineWake(at);
      else if (res === "woke_fuzzy") {
        this.gate = "discard"; // a guess: he chimes, nothing of this line goes anywhere
        this.onWake(true, true);
      } else {
        this.gate = "pending";
        this.closeEarly("not_confirmed");
      }
      return res;
    });
  }
  /** This line follows a wake (opened by the name, or said in the go-ahead window): the quick end of turn. */
  private afterWakeLine() {
    return this.mode === "always" && (this.uttAfterWake || this.lineWoke);
  }
  /** The whisper gate heard "Milo" with a request in frames [from, to) of a line that starts at sample `start`. The
   *  line goes on from that window; if the engine also hit inside it (rationed, or held after a refusal), from the
   *  hit, which is the end of the name. Whisper on this Mac gives a label, not word times, so without an engine hit
   *  up to about a second plus the window before the name may go too (VERIFY.md, known limit). */
  private fromName(frames: Float32Array[], start: number, from: number, to: number, hitAt: number) {
    if (hitAt >= start + from * FRAME && hitAt < start + to * FRAME) return fromSample(frames, start, hitAt);
    return frames.slice(from);
  }
  /** At least ~0.3 s of voice in these frames (more than the tail of the name). */
  private voicedAfter(frames: Float32Array[]) {
    const on = Math.max(0.011, this.floor * 2);
    return frames.filter((f) => frameRms(f) > on).length * FRAME >= RATE * 0.3;
  }

  private frame(input: Float32Array, band: Float32Array) {
    if (this.deaf) return;
    if (this.mode === "off") return;
    const data = new Float32Array(input); // copy: the browser reuses the buffer
    const at = this.sampleAt;
    this.sampleAt += data.length;
    this.hist.push({ at, f: data });
    if (this.hist.length > HIST) this.hist.shift();
    this.engineFrame(data, at);
    let sum = 0;
    let bsum = 0;
    for (let i = 0; i < data.length; i++) {
      sum += data[i] * data[i];
      bsum += band[i] * band[i];
    }
    const rawRms = Math.sqrt(sum / data.length);
    const bandRms = Math.sqrt(bsum / data.length);
    // Only energy in the voice band counts. Hum, fans, thumps and hiss mostly fall outside it.
    const voicey = rawRms > 0 && bandRms / rawRms > VOICE_RATIO;
    const rms = voicey ? bandRms : bandRms * 0.4;
    this.onLevel(this.muted ? 0 : Math.min(1, rms * 12));

    if (this.muted) {
      // Milo is talking. Keep a quiet ear open: if YOU talk over him (clearly louder than his own voice
      // leaking into the mic), stop him and start listening.
      this.ring.push(data);
      if (this.ring.length > 6) this.ring.shift();
      if (this.warmup > 0) {
        this.warmup--;
        this.echo = Math.max(this.echo, rms); // his loudest so far
        if (this.warmup === 0) this.onDebug("echo_measured", { echo: +this.echo.toFixed(4), userLevel: +this.userLevel.toFixed(4) });
        return;
      }
      if (!this.bargeOk) return;
      // You have to be clearly louder than his own voice in the mic, and about as loud as you normally talk.
      const { thresh } = bargeBar(this.echo, this.userLevel, this.echoFloor); // (src/renderer/bargeRule.ts)
      this.bargeHits.push(rms > thresh);
      if (this.bargeHits.length > BARGE_WINDOW) this.bargeHits.shift();
      this.bargeSeen.frames++;
      this.bargeSeen.thresh = thresh;
      if (rms > this.bargeSeen.peak) this.bargeSeen.peak = rms;
      if (rms > thresh) {
        this.bargeRun++;
        this.bargeSeen.over++;
        if (this.bargeRun > this.bargeSeen.run) this.bargeSeen.run = this.bargeRun;
      } else {
        this.bargeRun = 0;
        this.echo = Math.max(this.echo * 0.997, rms); // keep tracking his peaks, slowly forget
      }
      if (talkedOver(this.bargeHits) || (this.bargeRun >= BARGE_FRAMES_LOUD && rms > thresh * 1.6)) {
        this.bargeHits = [];
        this.onDebug("barge_in", { rms: +rms.toFixed(4), thresh: +thresh.toFixed(4), echo: +this.echo.toFixed(4), userLevel: +this.userLevel.toFixed(4) });
        this.bargedAt = Date.now();
        this.bargeRms = Math.max(rms, this.bargeSeen.peak);
        this.bargeRun = 0;
        this.lineStartAt = Date.now();
        this.newLine();
        this.lineSpokeEndAt = this.spokeEndAt;
        this.muted = false;
        this.hisTalking = false; // (he is cut off here; this line is marked as said over him)
        this.answerLineAsk = null; // (L3: a check line said over opens no answer window)
        this.onBargeIn(); // Milo stops talking right away (on this Mac)
        this.speaking = true;
        this.speech = [...this.ring];
        this.ring = [];
        this.quietRun = 0;
        // Hands-free: someone loud while Milo talks may be anyone in the room. Stopping him is local; the words
        // only go on if the on-device check hears "Milo" (same gate as any other hands-free line).
        if (this.mode === "always") {
          this.bargeLine = true;
          this.uttAddressed = false;
          this.gate = "pending";
        } else {
          this.uttAddressed = true;
          if (this.smart) {
            this.startStream();
            this.send(this.speech);
          }
        }
        this.onState("hearing", this.lineNo);
      }
      return;
    }

    // Hands-free is stricter: you have to be clearly louder than the room (close to the mic).
    const strict = this.mode === "always";
    let on = Math.max(strict ? 0.028 : 0.018, this.floor * (strict ? 4 : 3));
    // Once Milo knows how loud you are, quieter voices (other people, the TV) can't start a recording.
    if (strict && this.userLevel > 0) on = Math.max(on, this.userLevel * 0.5);
    const expecting = this.expecting;
    if (expecting) {
      on = Math.max(0.016, this.floor * 2.5, this.userLevel * 0.22); // a short, soft "yes" right after the ding
      this.expectPeak = Math.max(this.expectPeak, rms);
    }
    // End of your sentence = when it drops well below YOUR level, even if others keep talking.
    const off = Math.max(0.011, this.floor * 1.8, this.uttPeak * 0.2); // only real quiet ends it, not a softer phrase

    if (!this.speaking) {
      this.ring.push(data);
      if (this.ring.length > PRE_ROLL) this.ring.shift();
      if (this.streaming) {
        if (this.gated()) this.stopStream(); // hands-free, nobody talking to Milo: the room never streams
        else {
          this.send([data]); // keep Flux hearing the room so it can catch the start of your next turn
          if (++this.streamIdle > STREAM_IDLE) this.stopStream();
        }
      }
      if (rms > on) this.loudRun++;
      else {
        this.loudRun = 0;
        this.floor = this.floor * 0.95 + rms * 0.05; // learn the room's background noise
      }
      // (Dec 6, 11:40pm: Jake's quiet "next" never reached 4 loud frames, so no line even began)
      const cmdEar = this.mode === "always" && !!this.commands();
      if (this.loudRun >= (expecting ? 2 : cmdEar ? CMD_START_FRAMES : START_FRAMES)) {
        this.uttExpected = expecting;
        this.lineStartAt = Date.now();
        this.newLine();
        this.lineSpokeEndAt = this.spokeEndAt;
        if (this.hisTalking) this.hisVoiceInLine = true;
        this.onDebug("start", { mode: this.mode, rms: +rms.toFixed(4), on: +on.toFixed(4), floor: +this.floor.toFixed(4), smart: this.smart, expecting });
        this.speaking = true;
        this.speech = [...this.ring];
        this.uttAddressed = !this.gated();
        this.lineCovered = this.engineCovers(this.sampleAt - this.speech.length * FRAME);
        this.uttAfterWake = this.uttAddressed && this.mode === "always" && this.afterWake();
        this.confirmLine = this.uttAddressed && this.mode === "always" && this.needCheck();
        if (this.uttAddressed && this.mode === "always" && this.verdict) {
          // a line said while a strict hit still waits for whisper (the go-ahead window it opened): held here too
          this.uttAddressed = false;
          this.gate = "held";
          this.heldOn = this.verdict;
          this.stopStream();
        } else if (!this.uttAddressed) this.gate = "pending"; // held here until "Milo" is heard on this Mac
        else if (this.smart && !this.streaming) {
          this.startStream();
          this.send(this.speech); // the ~0.8 s before you were "loud enough", so first words aren't lost
        }
        this.ring = [];
        this.quietRun = 0;
        this.onState("hearing", this.lineNo);
      } else if (this.mode === "once" && ++this.idleFrames > ONCE_TIMEOUT) {
        this.setMode("off");
        this.onState("timeout");
      }
      return;
    }

    this.speech.push(data);
    this.uttEnergy.push(rms);
    this.uttPeak = Math.max(this.uttPeak * 0.985, rms);
    this.quietRun = rms < off ? this.quietRun + 1 : 0;
    if (this.lineCovered && !this.engineCovering()) this.lineCovered = false; // the engine stopped mid-line: whisper covers the rest
    if (this.gate === "pending" && !this.lineCovered && !this.scan && this.checks < MAX_CHECKS_LINE - 1 && this.speech.length >= this.retryAt) {
      // On-device wake checks, one at a time: the first at ~3 s or the first short pause (whichever comes first),
      // then one per ~3 s of new audio. Never two at once; at most MAX_CHECKS_LINE per line counting the last one
      // when it ends, and MAX_CHECKS_MIN a minute overall (see ask()).
      const first = this.checks === 0;
      const paused = this.quietRun >= PAUSE_CHECK && this.uttEnergy.filter((x) => x > 0.011).length * FRAME >= RATE * SHORT_MIN_S;
      if (first ? this.speech.length >= WAKE_HEAD || paused : this.speech.length - this.checkedTo >= WAKE_STEP) this.startCheck();
    }
    if (this.smart && this.streaming && !this.uttAddressed) {
      // (a stream left open by an earlier turn: this line didn't start in a follow-up window, so it never streams)
      this.stopStream();
      if (this.gate === "none") this.gate = "pending";
    }
    if (this.smart && this.streaming) {
      // Flux decides when you're done. We only step in if it goes quiet for a long time or runs too long.
      this.send([data]);
      this.streamIdle = 0;
      this.onPause(0);
      const capS = this.mode === "always" ? MAX_FRAMES_HF : MAX_FRAMES;
      // after a wake: Flux decides, and 700 ms of quiet is the backstop (longer if the words stop mid-thought)
      const nudge = this.afterWakeLine() ? Math.ceil((afterWakeQuietMs(this.lastPartial) * RATE) / 1000 / FRAME) : FLUX_NUDGE;
      if (!this.forcing && (this.speech.length >= capS || this.quietRun >= nudge || this.noVoiceRun >= FLUX_NUDGE + 8)) {
        // Flux is still waiting (other voices in the room, a trailing "um"...). Ask it to end the turn
        // on what it has: it sends back the words right away.
        this.forcing = true;
        this.forcedAtFrame = this.speech.length;
        this.onDebug("flux_nudge", { quietS: +((this.quietRun * FRAME) / RATE).toFixed(1), seconds: +((this.speech.length * FRAME) / RATE).toFixed(1) });
        window.milo.fluxForce();
      } else if (this.forcing && this.speech.length - this.forcedAtFrame >= FLUX_WAIT) {
        // Flux didn't answer at all: last resort, transcribe the recording ourselves.
        this.onDebug("flux_no_end", { quietS: +((this.quietRun * FRAME) / RATE).toFixed(1) });
        this.stopStream();
        this.fallbackAt = Date.now(); // (only here: a line that never streamed has no late copy to ignore, and
        // ignoring Flux for 4 s after it would swallow the request said right after "Hey Milo")
        this.finish(false, "flux_silent_fallback");
      }
      return;
    }
    // "Your voice" = clearly as loud as you were talking. Other people, quieter, don't reset the timer.
    const yours = rms > Math.max(off * 1.3, this.uttPeak * 0.3);
    this.noVoiceRun = yours ? 0 : this.noVoiceRun + 1;
    const quietP = this.quietRun / END_SILENCE;
    const voiceP = this.noVoiceRun / END_NO_VOICE;
    const p = Math.max(quietP, voiceP);
    if (p > 0.25) this.onPause(Math.min(1, (p - 0.25) / 0.75));
    else this.onPause(0);
    const cap = this.mode === "always" ? MAX_FRAMES_HF : MAX_FRAMES;
    const cmdLine = this.mode === "always" && this.gate === "pending" && this.speech.length <= CMD_LINE_FRAMES && !!this.commands(); // (never a line he is already listening to)
    const endQuiet = this.afterWakeLine() ? Math.ceil((afterWakeQuietMs("") * RATE) / 1000 / FRAME) : cmdLine ? CMD_END_SILENCE : END_SILENCE;
    if (this.quietRun >= endQuiet) this.finish(false, this.afterWakeLine() ? "silence_after_wake" : "silence");
    else if (this.noVoiceRun >= END_NO_VOICE) this.finish(false, "your_voice_stopped");
    else if (this.speech.length >= cap) this.finish(false, "too_long_cap");
  }

  /** A lesson control heard on this Mac: it moves the lesson; the audio and the words stay here. */
  private localCommand(r: `cmd:${string}`, seconds: number) {
    if (!this.commands()) return this.onDebug("dropped", { why: "command_late", seconds }); // the lesson closed meanwhile
    this.onDebug("local_command", { cmd: r.slice(4), seconds });
    this.onLocalCommand(r.slice(4));
  }
  /** "Milo" ... (a breath) ... "do part b for me". The name check on this Mac takes about half a second, and the
   *  request had already begun by then, so it began as a line with no name and was thrown away (Dec 8, Jake's
   *  Mac: he stopped for "Milo", then dropped the sentence that followed, three times). The exact name is
   *  confirmed now and the app has opened its window: the line being said at this moment IS the request, exactly
   *  as if it had begun a moment later. Only a line that young; an older one began before the name. */
  private promoteLine() {
    if (!this.speaking || this.gate !== "pending" || this.muted || this.mode !== "always" || !this.isAddressed()) return;
    const seconds = +((this.speech.length * FRAME) / RATE).toFixed(2);
    if (seconds > PROMOTE_MAX_S) return;
    this.onDebug("line_promoted", { seconds });
    this.bargeLine = false;
    this.scan = null;
    this.cmdSeen = null;
    this.gate = "none";
    this.uttAddressed = true;
    this.lineWoke = true;
    this.onState("hearing", this.lineNo);
    if (this.smart && !this.streaming) {
      this.startStream();
      this.send(this.speech);
    }
  }
  /** A hands-free line that never said "Milo": gone. Only its length and loudness are noted, never what was said. */
  private dropUnaddressed(seconds: number, d: DropInfo) {
    this.onDebug("dropped", { why: d.why, seconds });
    this.onDropped(d);
  }

  private finish(forced = false, reason = "silence") {
    const ptt = this.pushToTalk; // (a mic Milo reopened himself is "once" too, but never push-to-talk: W2 round 9)
    this.claimed = false; // (a claim is for one line: W2 round 10)
    const barged = this.bargeLine; // (this line began by talking over him)
    this.bargeLine = false;
    const began = this.lineStartAt; // (when this line began: not worked out later from how long the checks took)
    this.lineStartAt = 0; // (one line's start never stands in for the next line's: review, Dec 8)
    // (this line's number, from its start: it goes out with its words, also after a name check during which the next
    // line may already have started. W2 round 12)
    const line = this.lineNo;
    this.lineNo = 0;
    const spokeEnd = this.lineSpokeEndAt; // ("he just finished" as it was when this line began: L1, Dec 12)
    this.lineSpokeEndAt = 0;
    const hisVoice = this.hisVoiceInLine || this.hisTalking;
    this.hisVoiceInLine = false;
    // (L3: this line began inside the answer window after his check line, not over him, none of his voice in it)
    const win = this.answerWin;
    const inAnswer = !!win && !barged && !hisVoice && began > 0 && began >= win.from && began < win.until;
    const gate = this.gate;
    const covered = this.lineCovered;
    const engineWoke = this.engineLine;
    const gen = this.micGen;
    const confirmP = this.confirmP;
    const confirmAt = this.confirmAt;
    const verdict = this.heldOn;
    const lineHitAt = this.lineHitAt;
    const startAt = this.sampleAt - this.speech.length * FRAME; // (the line runs up to the frame just heard)
    const confirm = this.confirmLine;
    this.confirmLine = false;
    const scan = this.scan;
    const cmdSeen = this.cmdSeen;
    this.cmdSeen = null;
    const scanFrom = this.scanFrom;
    const scanTo = this.scanTo;
    const scanBefore = this.scanBefore;
    const checks = this.checks;
    const checkedTo = this.checkedTo;
    const quietAtEnd = this.quietRun;
    const frames = this.speech;
    const seconds = +((frames.length * FRAME) / RATE).toFixed(2);
    const peak = +this.uttPeak.toFixed(4);
    const energy = this.uttEnergy.filter((e) => e > 0.011).sort((a, b) => a - b);
    this.resetUtterance();
    const voiced = energy.length;
    // Typical loudness while talking (upper-middle of the voiced frames).
    const level = voiced ? energy[Math.floor(voiced * 0.7)] : 0;
    this.voicedFrames = voiced;
    this.lastLevel = level;
    const exp = this.uttExpected;
    this.uttExpected = false;
    const tooShort = voiced * FRAME < RATE * (exp ? 0.15 : MIN_VOICED_S);
    // Voice focus: in hands-free, ignore voices much quieter than yours (TV, people across the room).
    const tooFar = !exp && this.mode === "always" && this.userLevel > 0 && level < this.userLevel * 0.45;
    const userLevel = this.userLevel;
    this.onDebug("end", { reason, seconds, voicedS: +((voiced * FRAME) / RATE).toFixed(2), level: +level.toFixed(4), peak, userLevel: +userLevel.toFixed(4), floor: +this.floor.toFixed(4), mode: this.mode });
    this.onState("waiting");
    if (gate === "confirm" && confirmP) {
      // An unsure engine hit, still being checked on this Mac when the line ended. Only audio from the hit on may
      // ever leave, and only if the check heard the exact name.
      void confirmP.then((r) => {
        if (this.mode === "off" || this.muted || gen !== this.micGen) return this.dropUnaddressed(seconds, { why: "mic_closed", level, userLevel, gated: true });
        if (r === "woke_fuzzy") return this.onWake(true, true); // a guess: chime only, nothing sent
        // (a voice much quieter than the student's may still say "stop", never move the lesson. Dec 9 review.)
        if (isCommand(r) && tooFar && r !== "cmd:stop") return this.dropUnaddressed(seconds, { why: "too_quiet_not_you", level, userLevel, gated: true });
        if (isCommand(r)) return seconds <= CMD_MAX_S && voiced * FRAME <= RATE * CMD_MAX_VOICED_S ? this.localCommand(r, seconds) : this.dropUnaddressed(seconds, { why: "no_wake_word", level, userLevel, gated: true });
        if (r !== "woke" && r !== "woke_alone") return this.dropUnaddressed(seconds, { why: "no_wake_word", level, userLevel, gated: true });
        this.onWake(true);
        const after = fromSample(frames, startAt, confirmAt); // (not even the part of the hit's frame before it)
        if (this.voicedAfter(after)) this.onUtterance(encodeWav(after, RATE), false, forced, true, line);
      });
      return;
    }
    if (gate === "held") {
      // A strict hit (or a line in its go-ahead window) whisper hasn't confirmed yet: the audio waits HERE.
      // Confirmed in time: handed on. Anything else: deleted, nothing sent.
      const drop = (why: DropInfo["why"]) => {
        this.onDebug("dropped", { why, seconds });
        this.onDropped({ why, level, userLevel, gated: false });
      };
      if (engineWoke && !this.voicedAfter(frames)) return drop("no_words"); // only the name: nothing to send, ever
      if (!engineWoke && (tooShort || tooFar)) return drop(tooShort ? "too_short" : "too_quiet_not_you");
      if (!verdict) return drop("after_name");
      void verdict.then((ok) => {
        if (!ok || this.mode === "off" || this.muted || gen !== this.micGen) return drop("after_name");
        this.onUtterance(encodeWav(frames, RATE), this.pushToTalk, forced, engineWoke, line);
      });
      return;
    }
    if (gate === "open" && engineWoke && !this.voicedAfter(frames)) {
      // only the name (the engine heard it and he already woke): nothing to send; the go-ahead window waits
      this.onDebug("dropped", { why: "name_only", seconds });
      this.onDropped({ why: "no_words", level, userLevel, gated: false });
      return;
    }
    if (gate === "discard") {
      // what came after a misheard name: gone, here
      this.onDebug("dropped", { why: "after_name", seconds });
      this.onDropped({ why: "after_name", level, userLevel, gated: false });
      return;
    }
    if (gate === "pending") {
      // Hands-free, and "Milo" hasn't been heard in this line yet. It is decided ON this Mac, by the wake word
      // alone: a short "Hey Milo" or a quiet one still counts; a line without it is dropped whatever its length.
      const drop = (why: DropInfo["why"]) => this.dropUnaddressed(seconds, { why, level, userLevel, gated: true });
      // a cough, a click: not even checked (a lesson is up: "next" can be one counted frame, so it is checked)
      if (voiced * FRAME < RATE * (this.commands() ? 0.06 : SHORT_MIN_S)) return drop("too_short");
      // the wake engine heard all of it and never heard the name: gone (no slow whisper check needed)
      // (a lesson is up: a short "next" has no name in it, so the on-device check still hears it out)
      if (covered && !this.commands()) return drop(tooShort ? "too_short" : tooFar ? "too_quiet_not_you" : "no_wake_word");
      void (async () => {
        let r: WakeResult = scan ? await scan : cmdSeen ? cmdSeen.r : "no";
        let from = scan || !cmdSeen ? scanFrom : cmdSeen.from;
        let to = scan ? scanTo : cmdSeen ? cmdSeen.to : 0;
        const covered = r === "busy" ? scanBefore : checkedTo; // a check that never ran covered nothing
        // A control counts only when ONE check heard the whole (short) line from its start: "Next... Milo, what
        // time is it?" or "Again. <a minute of chat>" is not a control (the rest is checked as usual).
        // (Dec 7, Jake: "go back" was heard by a check that ran just before the line's last quiet second ended, the
        // line was one frame longer than "the check plus the quiet", and the control was thrown away, three times.
        // What matters is that nobody SPOKE after what the check heard: a silent tail of any length is fine.)
        const on = Math.max(0.011, this.floor * 2);
        const spokenAfter = (t: number) => frames.slice(t).filter((x) => frameRms(x) > on).length;
        const wholeLine = (f: number, t: number) => f === 0 && (frames.length - t <= quietAtEnd || spokenAfter(t) <= 1) && seconds <= CMD_MAX_S && voiced * FRAME <= RATE * CMD_MAX_VOICED_S;
        if (isCommand(r) && !wholeLine(from, to)) r = "no";
        // What the checks so far haven't covered (more than just the quiet at the end): one last check.
        if (!isWoke(r) && !isCommand(r) && r !== "unavailable" && checks < MAX_CHECKS_LINE && frames.length - covered > quietAtEnd) {
          from = Math.max(0, covered - WAKE_OVERLAP);
          to = frames.length;
          r = await this.ask(frames.slice(from));
          if (isCommand(r) && !wholeLine(from, to)) r = "no";
        }
        // (the mic was turned off, or Milo started talking, while it was being checked: nothing goes on)
        if (this.mode === "off" || this.muted || gen !== this.micGen) return drop("mic_closed");
        if (isSaid(r)) r = "no"; // (only the one whole-line check below may say this)
        if (isCommand(r)) return this.localCommand(r, seconds);
        // He was talked over during a lesson, by a voice at the student's usual level, and no "Milo" was heard:
        // this Mac reads the whole line once more and judges whether it is for him and about the lesson
        // (src/main/lessonLine.ts). Only then do its WORDS go on, and only into the lesson. Nothing is sent to
        // decide this. Not a lesson, not an interruption, too quiet or too long: dropped as always.
        const ctx = this.commands();
        // The same holds for a line that began within 20 s of him finishing a line ("Ready for part B?" ...
        // "do part b for me"): he was just talking to them. Dec 8, Jake's Mac: said four times, dropped four times.
        // (A short line is read too: "wait, why?" is under a second. The judge on the Mac drops noise.)
        // (the line's own start time, taken when it began; two such lines in a row at most; and only once this
        // Mac knows how loud the student is, so "not much quieter than the student" means something)
        // (L1, Dec 12: judged by the stamp this line began under, so his next line starting and ending while the
        // reply is still open does not push the reply out of the window it began in)
        // (L3, Dec 12, Jake: a line begun inside the 5 s after his check line is read too, with the check question
        // and the lesson's answer, so a short answer counts. A short answer is its own allowance: the two no-name
        // replies don't limit it, and it doesn't use one.)
        // (L3 round 2: anything else in the window keeps today's rule. `replyOk` is today's reply rule on its own;
        // when it says no, the window may pass a short answer only (`answerOnly`: the gate skips the lesson-line
        // judge), so the window never gets around the reply chain. afterHim = inAnswer || replyOk, spelled out as it
        // was: tests/lessonLine.test.ts reads that line.)
        const replyOk = began > 0 && spokeEnd > 0 && began >= spokeEnd && began - spokeEnd < LESSON_REPLY_MS && this.replyChain < REPLY_CHAIN_MAX;
        const afterHim = inAnswer || (began > 0 && spokeEnd > 0 && began >= spokeEnd && began - spokeEnd < LESSON_REPLY_MS && this.replyChain < REPLY_CHAIN_MAX);
        if (!isWoke(r) && (barged || afterHim) && ctx && !tooFar && this.userLevel > 0 && seconds <= BARGE_LINE_MAX_S && this.wakeCheck) {
          const about = this.lessonAbout();
          const s = await this.wakeCheck(encodeWav(frames, RATE), { ...ctx, barged: true, about, ...(inAnswer && win ? { answer: win.ask, ...(replyOk ? {} : { answerOnly: true }) } : {}) }).catch(() => "no" as const);
          if ((this.mode as string) === "off" || this.muted || gen !== this.micGen) return drop("mic_closed");
          // (one answer only: another line took the window, or it was cancelled, while this one was being read)
          if (inAnswer && isSaid(s) && this.answerWin !== win) return drop("no_wake_word");
          if (isSaid(s) && this.commands()) {
            if (inAnswer) {
              this.answerWin = null; // (one accepted line closes the window)
              this.onDebug("answer_window", { used: true, ms: began - (win?.from ?? began) }); // (never the words)
            }
            // (L3 round 2: only a short answer in the window is free. A window line passed by the lesson-line judge
            // is a no-name reply like any other: it uses one, and echoed() gives it back. The gate does not say which
            // judge passed it, so the same pure answer rule is asked again here, on the same words.)
            const free = inAnswer && !!win && answerLine(s.slice(5), win.ask, about);
            if (!barged && !free) this.replyChain++;
            this.onDebug("barge_line", { seconds, chars: s.length - 5, how: barged ? "over" : "reply" }); // (never the words)
            // (L1-b: the app may call echoed() in this same call, when it throws the line away as his own echo)
            this.replyRefundable = !barged && !free; // (a short answer in the window used no reply)
            try {
              return this.onLessonLine(s.slice(5), { over: barged, sinceHim: barged ? 0 : began - spokeEnd, hisVoice });
            } finally {
              this.replyRefundable = false;
            }
          }
          if (isCommand(s)) return this.localCommand(s, seconds);
          // (this one read of the whole line heard the name after all: it is handled as any line with the name)
          if (isWoke(s)) (r = s), (from = 0), (to = frames.length);
        }
        if (!isWoke(r)) return drop(tooShort ? "too_short" : tooFar ? "too_quiet_not_you" : "no_wake_word");
        if (r === "woke_alone" || r === "woke_fuzzy") {
          // That window was only "(hey) Milo": he wakes. It, and everything before it, never leaves this Mac.
          this.onWake(true, r === "woke_fuzzy");
          if (r === "woke_alone") this.promoteLine();
          // Said after the exact name: the request, if the app really opened its window. After a mishearing
          // (a guess): nothing of this line goes anywhere.
          if (r === "woke_alone" && frames.length - to > quietAtEnd + 1 && this.isAddressed()) this.onUtterance(encodeWav(frames.slice(to), RATE), false, forced, false, line);
          return;
        }
        // "Milo" with a request: handed on from the window that heard it. Earlier audio stays here.
        this.onWake(false);
        this.onUtterance(encodeWav(this.fromName(frames, startAt, from, to, lineHitAt), RATE), false, forced, true, line);
      })();
      return;
    }
    // (a line that said "Milo" is never dropped for being short or quiet)
    if (gate !== "open" && (tooShort || tooFar)) {
      const why = tooShort ? "too_short" : "too_quiet_not_you";
      this.onDebug("dropped", { why, seconds });
      this.onDropped({ why, level, userLevel, gated: false });
      return; // too short to be words; keep listening
    }
    const wav = encodeWav(frames, RATE);
    const once = this.mode === "once";
    // Push-to-talk: DON'T close the mic yet. Keep it open a few more seconds in case you keep going.
    if (once) this.idleFrames = Math.max(0, ONCE_TIMEOUT - FOLLOW_FRAMES);
    if (confirm && gate !== "open") {
      // a card is waiting for the student's OK: was the exact wake word in this line? (asked on this Mac; the wake
      // engine's own opinion is never enough for this)
      void this.ask(frames).then((r) => {
        if (this.mode !== "off") this.onUtterance(wav, ptt, forced, r === "woke" || r === "woke_alone", line);
      });
      return;
    }
    this.onUtterance(wav, ptt, forced, gate === "open", line);
    this.capTalk();
  }
}

/** These frames (the first starts at absolute sample `start`) from sample `at` on: earlier frames dropped, and the
 *  samples before `at` in the first frame kept blanked. (pure) */
export function fromSample(frames: Float32Array[], start: number, at: number): Float32Array[] {
  const k = Math.max(0, Math.min(frames.length, Math.floor((at - start) / FRAME)));
  const out = frames.slice(k);
  const cut = at - (start + k * FRAME);
  if (out.length && cut > 0) {
    const f = new Float32Array(out[0]);
    f.fill(0, 0, Math.min(f.length, cut));
    out[0] = f;
  }
  return out;
}

export function encodeWav(frames: Float32Array[], rate: number): ArrayBuffer {
  const n = frames.reduce((a, f) => a + f.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, n * 2, true);
  let o = 44;
  for (const f of frames) {
    for (let i = 0; i < f.length; i++, o += 2) {
      const s = Math.max(-1, Math.min(1, f[i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
  }
  return buf;
}
