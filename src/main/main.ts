// First: smoke mode (only when MILO_SMOKE=1) must be set up before anything else reads the environment.
import { snapCrop, snapToPt } from "./snap";
import { smokeFakeMic, smokeOn } from "./smoke";
import "./friendBuild"; // (a friend's test build, and only that)
import { devTest } from "./devTest"; // (`npm run dev:test`, and only that)
import {
  app,
  BrowserWindow,
  session,
  clipboard,
  desktopCapturer,
  nativeImage,
  globalShortcut,
  ipcMain,
  screen,
  systemPreferences,
  shell,
  powerMonitor,
  dialog,
  Menu,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import dotenv from "dotenv";
import { speak } from "./voice";
import { closeLocalVoice, exitSafely } from "./onDevice";
import { log as bb, saveClip, timer, LOG_DIR, LOG_FILE, clipCount, clipsOn, deleteClips, oldLogCount, deleteOldLogs, quietWords, stamp as logStamp } from "./blackbox";
import { startRecord } from "./sessionRecord";
import { dropGraphics, Quitter, startQuitWatchdog } from "./quit";
import { checkWake, ctxFromIpc, sweepWakeTemp } from "./wakeGate";
import { WakeEngine, wakeModelDir } from "./wakeEngine";
import { localEars, onQuickFail, onQuickProven } from "./onDevice";
import { quickProof, quickProofOk, quickState } from "./whisper";
import { closeFlux, fluxAvailable, forceEndTurn, onFlux, openFlux, sendAudio } from "./flux";
import { macSpeak } from "./macvoice";
import { bridgeConnected, call as ext, extensionTooOld, onExtensionConnected, registerNativeHost, startBridge, stopBridge } from "./bridge";
import { findDoc } from "./findDoc";
import { firstLook, propose, preview, applyToDoc, exportText, type Source as PaperSource } from "./paperFlow";
import { SimDoc } from "./docSim";
import { CouldntLook, findAssignment } from "./assignmentMatch";
import { undoChanges, type Change, type DocIO } from "./docAgent";
import { runWebTask } from "./webagent";
import { addNote, allNotes, registerKit } from "./kitipc";
import { prebuild } from "./studyToday";
import { screenSeen, seenFromLocate } from "./taskClass";
import { listItems, registerLibrary } from "./library";
import { loadIndex } from "./classFiles";
import { phone, phoneHomeGone, phoneMiloBusy, startPhone } from "./phoneIpc";
import { registerDue, schoolRead, withoutTicked } from "./dueStore";
import { dueTopics, topicStates, weakTopics } from "./studyStore";
import { classBrief, joinClass, type ClassMemory } from "./classMemory";
import { registerFriends, saveScreens, stopMaking } from "./friendsIpc";
import { addOwnFile } from "./ownFiles";
import { remakeMap } from "./examMapStore";
import { registerOwnVoice } from "./ownVoiceIpc";
import { appRoad, END_OF_PAGE, WEBBY, helperSoon, noteLine, Repeats, sameScreen, thumb as screenThumb, type Thumb } from "./taskLoop";
import { runReport } from "./reportRun";
import { reportText } from "./report";
import { quitAfterTest, runSelfTest, selfTestOn } from "./selftest";
import { jobBenchOn, quitAfterBench, runJobBench } from "./jobbench";
import { makeGamePlan } from "./homework";
import { startSync } from "./sync";
import { readSafe, writeSafe } from "./safeFile";
import { denyAll, followScreen, onlyMilo, reloadOnCrash } from "./windowCare";
import { isJob, lastJob, resumable, resumeJob, startJob, type JobDeps } from "./jobs";
import { getProfile, setProfile, type Profile } from "./profile";
import { usageToday, spentToday } from "./usage";
import { asJob, bigJob, openJob, quitJobs, refusedText, sweep as endOldJobs, type BigJob, type How } from "./bigJob";
import { andSay, forTheRest, FREE, paperJobOf } from "./monthWords";
import { monthNow, noteUsage, onMonthLine } from "./monthLimit";
import { outOfAI } from "./limitWords";
import { awayWatch } from "./away";
import { notice } from "./notice";
import { pickFiles } from "./openFile";
import { docsBatch, docsFull, docsNew, calendarAdd, calendarBusy, calendarDelete, calendarUpcoming, docsCreate, GoogleNotConnected, googleConnect, googleDisconnect, googleStatus, gmailDeleteDraft, gmailDraft, gmailSendDraft, gmailUnread, hasGmail, refreshGoogleConfig } from "./google";
import { activity, did, registerActivity, metrics } from "./activityLog";
import { writePaper } from "./paper";
import { asideFor, homeWin, openHome, toHome, whenHomeGone } from "./home";
import { addChunk, discardLecture, fileLecture, finishLecture, finishLeftovers, forgetLectureNote, lectureNow, startLecture } from "./lecture";
import { classFor, classNamed, COLORS, loadClasses, saveClasses, setClassClock, SUBJECT_WORDS, type Klass } from "./classes";
import { mergeD2l } from "./classSync";
import { parsePaperAsk, type PaperAsk } from "./paperFormat";
import { composeEmail, parseEvent, sayCalendar, sayMail } from "./googleai";
import { feedUrl } from "./school";
import { checkMath, fixNote, isQuantitative, mathHint, mathNote, type MathVerdict } from "./mathcheck";
import { COULDNT } from "./verify";
import { postProof, undoneText } from "./activity";
import { askForecast, setFinalWeight } from "./grades";
import { addScore, gradeNow, readSyllabus } from "./gradebook";
import { liveDoc } from "./liveDoc";
import { inArea, labelNum, wantedRange } from "./sweepCore";
import { chooseWindow, cut, middle, isBubble, isChat, questionOwner, scrollSpot, seesTwo, visibleWindows, type Win } from "./runWindow";
import { PDFDocument } from "pdf-lib";
import { dataSummary, docxParts, sheetsFor, topicOf, type Part } from "./homeworkFile";
import { answerThem, groups, isWarm, listOnce, MANY_PAGES, pick, sayWhole, toldAs, wholeOf, type Page, type Question } from "./homeworkAsk";
import { fileKind } from "./officeText";
import { PlaceMemory, type Place } from "./samePlace";
import { areaPixels, moveOn, type Picture } from "./pageMove";
import { SweepLooks } from "./sweepLooks";
import { areThere, around, wordsOf, type Words } from "./tagCheck";
import { onD2lState, recheckOnConnect, d2lOrigin, calendarFeedUrl, subscribePageUrl, d2lCheck, keepSignedIn, courses as d2lCourses, gradeSheet as d2lSheet, matchCourse as d2lMatch, links as d2lLinks, SignInNeeded, courses, matchCourse, discussionTopics, topicPosts, myUserId, postToTopic, deletePost, topicUrl, fileBase64, contentTopics, D2L_LE, d2lOptional, type Course, type DTopic, type DPost } from "./d2l";
import { editPaper, undoEdits, citePaper, removeBlock } from "./writing";
import { docIdFrom } from "./docEdit";
import { chooseTopic, discussionPlan, draftDiscussion, openSpots, requirementsOf, spotsText, toHtml, type DiscPlan, type Draft } from "./discussions";
import { classMem, forgetClassContext, guessedClassLine, namesOtherClass, pickD2lClass, withRecentClass } from "./classPick";
import { draftHolder, type OpenDraft } from "./classResolve";
import { askedWhichClass, convo, draftReplaceAsk, resolveTurn, routeLine, wantsReplace } from "./convoState";
import { dueRead, forgetClasses, SLOW_D2L, gradeAnswer, readClasses, syllabusTurn, type DueResult } from "./classData";
import { answerClasses } from "./classesAsk";
import { prepQuiz } from "./quizPrep";
import { openAssignment, type OpenedAssignment } from "./assignmentOpen";
import { answeredCount, keepIfSure, solveToDoc, sortAssignment, sortedFrom, type Sorted } from "./assignmentWork";
import { buildSpec, type Answers, type Spec } from "./assignmentSpec";
import { partsLeft, Stopped, writeToSpec, type SpecProgress } from "./assignmentWriter";
import { clearPaper, loadPaper, pendingOf, saveDir, savePaper } from "./writeSave";
import { saveSyllabus } from "./syllabusStore";
import { readThis, textOf } from "./reading";
import { changed, WatchGate } from "./watchGate";
import { citeLine, styleOf } from "./citations";
import { callTool, doPartFromText } from "./brain";
import { locateLine, planLesson, regionMoved, type Again } from "./lessonParts";
import { ReplayRecorder } from "./replayRecord";
import { coarseW, fineW, follow, followStill, sameShape, startFollow, toGray, type Follow, type Found, type Gray, type Views } from "./pageFollow";
import { LessonCache, problemKey, runFastLook, sameProblem, StepReader, type Located } from "./lookFast";
import { models } from "./gateway";
import { makeExam, withQuestions } from "./exam";
import { transcribe } from "./ears";
import { binaryPath, screenElements, stopNative } from "./native";
import { schoolPage, TRY_LINE, TRY_OK, TURN_IN_LINE } from "./commit";
import { clickHeld, focusOf, keyHeld, toAddress, type GuardDeps, type Page as WebPage } from "./pressGuard";
import { account, deleteAccount, ensureAccount, onOtherStudent, settleAccount, onAccountChange, sendCode, signOut, startCallbackServer, SUPABASE_ANON, SUPABASE_URL, userId, verifyCode } from "./account";
import { forget, forgetAll, memories, onRemember, remember, syncMemories } from "./memory";
import { captureError, identify, recentEvents, sendFeedback, startTelemetry, track } from "./telemetry";
import { allowForSession, backToWork, startFocus, stopFocus } from "./focus";
import { isBrowser, planBlocks } from "./focusRules";
import { backend, clockAhead, rest } from "./account";
import { activateApp, chromeWindowCount, click, scrollAt, ensureBrowser, resolveApp, frontApp, isRunning, openApp, openFolder, openLatestDownload, openUrl, pressKeys, quitApp, typeText } from "./hands";
import { plan } from "./quick";
import { type ResearchEvent, research } from "./research";
import { buildTool, type BuildEvent } from "./builder";
import { askScreen, findOption, locateTarget, suggestActions, preflightCheck, readAiPolicy, scanHeadings, teachSectionAI } from "./brain";
import { teachSection, type Want } from "./studySection";
import { createTray, extensionDirs, firstRunDefaults, loadKeys } from "./appshell";
import { isPaused, PAUSED_TEXT, pauseState, setPause } from "./pause";
import { registerWork, work } from "./work";
import { looksLikeRubric, NEW_LOOK_KEY, newLookToggle, prefs, setPrefs, withEnv, type Prefs } from "./prefs";
import { CONSENT_TEXT, deleteWrongReport, listWrongReports, sendWrongReport, type ReportDeps, type ReportInput } from "./wrongReport";
import { allowed as ruleAllows, cleanPolicy, holdBackLine, ruleFor, type Act, type Level } from "./classRules";
import { loadRules, saveRule } from "./classRulesStore";
import { setClassMemo, setStudentContext, type StudentContext } from "./studentContext";
import { checklist, EXTENSION_OLD, problems, type FixKind, type Probe } from "./checkup";
import { clampRect, decideTarget, namesATarget, needsWhichCheck, worthFocusing, inRegion } from "./areaRules";
import { docxText, syllabusSource } from "./syllabus";
import { activeTab, frontWindow, windowsOnScreen } from "./focus";
import { asksToTake, liveAttempt, onlyHomework, onlyPractice, THEIR_TEST } from "./theirTest";
import { IS_IT_REAL, takeWord, testWord, wordFor, wordGiven, wordIn } from "./testWord";
import { checkForUpdate, installUpdate, startUpdater, startUpdates, updateReady } from "./updater";
import { Action, askMilo, askMiloStream, noteChat, classify, RouteCtx, makeQuiz, readBrief, setNewHome, setUserName, sweepPlan, type SweepItem, watchCheck, ChatMessage, checkAnswer, locateInCrop, nextActions, setCharacter, makePractice, Mode, teachFromScreen, TeachResult, locateProblem, streamLesson, type ProblemFound } from "./brain";
import { stepsLine } from "./researchProcess";

// Milo's name everywhere macOS shows it (the app menu, Activity Monitor in a dev run): never "Electron".
app.setName("Milo");
if (!app.isPackaged) dotenv.config({ path: path.join(app.getAppPath(), ".env") }); // dev keys only; installed Milo uses the student's account
startTelemetry();
// One Milo at a time (login item + opening the app = still one frog).
let settled = true;
if (!app.requestSingleInstanceLock()) app.quit();
else settled = settleAccount(); // before anything reads a file of the student's: whose things are on this Mac (owner.ts)

// ---------- black-box log: every request Milo handles, how long it took, what came back ----------
// (stt and wake-check: what the mic heard is never copied into the log here; see "heard" in the app's own lines)
// (sweep-step and sweep-read write their own lines: counts and milliseconds, never what is on the page)
const QUIET = new Set(["milo:region-check", "milo:watch-check", "milo:mic-access", "milo:hands-access", "milo:log-flag", "milo:own-voice", "milo:own-voice-hear", "milo:stt", "milo:wake-check", "milo:wake-prepare", "milo:wake-feed", "milo:sweep-step", "milo:sweep-read"]);
// (the open screens and files: friendsIpc writes its own line, never a word of what is on them)
QUIET.add("milo:friends");
// (the phone's code is a secret, and what it sends and what is due are the student's own words)
for (const c of ["milo:phone", "milo:due", "milo:account-delete"]) QUIET.add(c);
const brief = (v: unknown): unknown => {
  if (v instanceof ArrayBuffer) return { bytes: v.byteLength };
  if (ArrayBuffer.isView(v)) return { bytes: v.byteLength };
  if (typeof v === "string") return v.length > 400 ? v.slice(0, 400) + "…" : v;
  if (Array.isArray(v)) return v.length > 8 ? [...v.slice(-8).map(brief), `(+${v.length - 8} more)`] : v.map(brief);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = brief(x);
    return o;
  }
  return v;
};
// The full record (src/main/sessionRecord.ts): OFF unless this Mac's owner turned it on. Everything asked and
// answered, in order, on this Mac only, deleted after a week. Never pictures, sound or secrets.
const rec = startRecord(LOG_DIR, logStamp, app.getVersion());
if (rec) bb("main", "record_on", {}); // (a label: the timeline shows that this session was recorded)
// (sound going by frame by frame, and the timeline's own lines: far too many, and nothing a replay needs)
const REC_SKIP = new Set(["milo:own-voice", "milo:own-voice-hear", "milo:wake-feed", "milo:flux-audio", "milo:log", "milo:log-quiet", "milo:set-clickable", "milo:frog-rect"]);
{
  const orig = ipcMain.handle.bind(ipcMain);
  (ipcMain as unknown as { handle: typeof ipcMain.handle }).handle = (channel, fn) =>
    orig(channel, async (e, ...args) => {
      const done = timer();
      try {
        const out = await fn(e, ...args);
        const ms = done();
        if (!QUIET.has(channel)) bb("ipc", channel.replace("milo:", ""), { ms, args: brief(args), out: brief(out) });
        if (rec && !REC_SKIP.has(channel)) rec.ask(channel, args, out, ms);
        return out;
      } catch (err) {
        const ms = done();
        bb("ipc", channel.replace("milo:", "") + "_crash", { ms, args: QUIET.has(channel) ? "" : brief(args), error: String((err as Error)?.stack ?? err) });
        if (rec && !REC_SKIP.has(channel)) rec.ask(channel, args, { error: String((err as Error)?.message ?? err) }, ms, true);
        throw err;
      }
    });
  if (rec) {
    const on = ipcMain.on.bind(ipcMain);
    (ipcMain as unknown as { on: typeof ipcMain.on }).on = (channel, fn) =>
      on(channel, (e, ...args) => {
        if (!REC_SKIP.has(channel)) rec.tell(channel, args);
        return fn(e, ...args);
      });
  }
}
process.on("uncaughtException", (err) => bb("main", "uncaught", { error: String(err?.stack ?? err) }));
process.on("unhandledRejection", (err) => bb("main", "unhandled_rejection", { error: String((err as Error)?.stack ?? err) }));

const isDev = process.env.MILO_DEV === "1";
let overlay: BrowserWindow | null = null;

function createOverlay() {
  // One transparent window covering the whole work area. Milo lives inside it.
  const { workArea } = screen.getPrimaryDisplay();

  overlay = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: true,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true, // live web pages inside the research panel
      // Milo's overlay is see-through, so Chromium thinks it's "in the background" and slows its timers
      // (the "Got it" countdown froze, lock-in timers drift). He's always on screen: never throttle him.
      backgroundThrottling: false,
    },
  });

  overlay.setAlwaysOnTop(true, "floating");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Keep Milo out of his own screenshots (and out of screen shares).
  overlay.setContentProtection(true);
  // Clicks pass through to the apps underneath, except where Milo or his UI is.
  overlay.setIgnoreMouseEvents(true, { forward: true });

  if (isDev) {
    overlay.loadURL("http://127.0.0.1:5173");
  } else {
    overlay.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  overlay.on("closed", () => (overlay = null));
  // his page crashed: clicks go to the apps underneath again (never a dead sheet over the screen), and he comes back
  reloadOnCrash(overlay, "overlay", () => {
    overlay?.setIgnoreMouseEvents(true, { forward: true });
    closeFlux();
    micLive = false;
    onMicLive();
  });
  // the full record also keeps what the main process tells the window (lesson progress, live words, the box)
  if (rec) {
    const wc = overlay.webContents;
    const send = wc.send.bind(wc);
    wc.send = (channel: string, ...args: unknown[]) => {
      rec.push(channel, args);
      return send(channel, ...args);
    };
  }
}

// ---------- screen capture ---------------------------------------------------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SCREEN_PERMISSION_HELP =
  "I can't see your screen yet! Open System Settings > Privacy & Security > Screen & System Audio Recording, turn on Terminal (and Electron if it is listed), then quit me and start me again.";

type Shot = {
  full: Electron.NativeImage; // full-resolution screenshot
  pxPerPt: number; // full-image pixels per screen point
  bounds: Electron.Rectangle;
  workArea: Electron.Rectangle;
};
let lastShot: Shot | null = null;

async function captureScreen(quiet = false): Promise<{ ok: true; shot: Shot } | { ok: false; text: string }> {
  if (isPaused()) return { ok: false, text: PAUSED_TEXT };
  if (smokeOn()) return { ok: false, text: SCREEN_PERMISSION_HELP }; // smoke test: never ask macOS for screen recording
  const display = screen.getPrimaryDisplay();
  const { bounds, workArea, scaleFactor } = display;

  if (process.platform === "darwin") {
    const status = systemPreferences.getMediaAccessStatus("screen");
    if (status === "denied" || status === "restricted") return { ok: false, text: SCREEN_PERMISSION_HELP };
  }

  // Content protection should hide Milo already; fade him out for the shot as a backup.
  // (quiet: a background look at the page while he is talking. No fade, so his box never blinks; content protection hides him.)
  if (!quiet) {
    overlay?.setOpacity(0);
    await sleep(70);
  }
  try {
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) },
    });
    const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) return { ok: false, text: SCREEN_PERMISSION_HELP };
    if (process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      return { ok: false, text: SCREEN_PERMISSION_HELP };
    }
    const full = src.thumbnail;
    const shot: Shot = { full, pxPerPt: full.getSize().width / bounds.width, bounds, workArea };
    if (!quiet) lastShot = shot;
    return { ok: true, shot };
  } catch (err) {
    return { ok: false, text: `I couldn't see your screen: ${(err as Error).message}` };
  } finally {
    if (!quiet) overlay?.setOpacity(1); // (a quiet look never faded him, and must not un-fade him under another capture)
  }
}

/** Downscale so the long edge is at most `max` pixels. Returns the jpeg and its size. */
function toJpeg(img: Electron.NativeImage, max: number) {
  const { width, height } = img.getSize();
  const k = Math.min(1, max / Math.max(width, height));
  const out = k < 1 ? img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: "best" }) : img;
  const size = out.getSize();
  return { b64: out.toJPEG(85).toString("base64"), size, k };
}

// ---------- which part of the screen ----------------------------------------
// A box the student dragged > the thing they named ("the stats one") > the window they're working in.
// Milo still sees the whole screen (so clicks and boxes line up); everything outside the part that matters is dimmed.

type ScreenRect = { x: number; y: number; width: number; height: number }; // screen points
let pickedArea: { box: ScreenRect; app: string; at: number } | null = null;
let workWindow: { app: string; box: ScreenRect } | null = null;
const MILO_APP = /^(milo|electron)$/i;
setInterval(async () => {
  if (isPaused() || smokeOn()) return; // smoke test: no peeking at other apps (it can trigger a permission prompt)
  const w = await frontWindow().catch(() => null);
  if (!w?.app || MILO_APP.test(w.app)) return; // clicking Milo shouldn't change what he looks at
  workWindow = w.frame ? { app: w.app, box: { x: w.frame.x, y: w.frame.y, width: w.frame.w, height: w.frame.h } } : null;
  // switched to another app a while after picking (clicking into the picked window right away is normal)
  if (pickedArea && pickedArea.app && pickedArea.app !== w.app && Date.now() - pickedArea.at < 90e3) pickedArea.app = w.app; // clicked into the window they picked
  else if (pickedArea && pickedArea.app && pickedArea.app !== w.app) {
    pickedArea = null; // moved on to another app: the box no longer means anything
    overlay?.webContents.send("milo:area-cleared");
  }
}, 3000);

/** Overlay (Milo's window) points -> screen points, and back. */
const overlayToScreen = (b: ScreenRect, wa = screen.getPrimaryDisplay().workArea): ScreenRect => ({ ...b, x: b.x + wa.x, y: b.y + wa.y });
const screenToOverlay = (b: ScreenRect, wa = screen.getPrimaryDisplay().workArea): ScreenRect => ({ ...b, x: b.x - wa.x, y: b.y - wa.y });

ipcMain.handle("milo:area-set", async (_e, box: ScreenRect | null) => {
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width < 20 || box.height < 20) {
    pickedArea = null;
    return { ok: true };
  }
  pickedArea = { box: overlayToScreen(box), app: workWindow?.app ?? "", at: Date.now() };
  bb("area", "picked", { w: Math.round(box.width), h: Math.round(box.height), app: pickedArea.app });
  track("area_picked", {});
  return { ok: true };
});

/**
 * Where to focus for this request. `said` = what they asked ("help with the stats one"); `named` = try to find it by name.
 * Returns the focus in SMALL-image pixels, or an ask (two things match) for the page to show as buttons.
 */
async function focusFor(
  shot: Shot,
  small: { b64: string; size: { width: number; height: number }; k: number },
  said = "",
  named = true,
  quiet = false, // (a check before anything is shown: never flash the area)
  run: PlaceRun | null = null // (a homework run has its own window)
): Promise<{ box: ScreenRect | null; how: string; label?: string } | { ask: { question: string; options: { label: string; box: ScreenRect }[]; redo: string } }> {
  const k = small.k * shot.pxPerPt;
  const toPx = (b: ScreenRect) => clampRect({ x: (b.x - shot.bounds.x) * k, y: (b.y - shot.bounds.y) * k, width: b.width * k, height: b.height * k }, small.size.width, small.size.height);
  const toScreen = (b: ScreenRect) => ({ x: shot.bounds.x + b.x / k, y: shot.bounds.y + b.y / k, width: b.width / k, height: b.height / k });
  if (pickedArea) return { box: toPx(pickedArea.box), how: "picked" };
  // Named it ("the stats one") or not ("help with this"): either way, if two separate things are on screen
  // and it's not clear which, ask instead of guessing.
  if (named && said) {
    const r = await locateTarget(small.b64, small.size, said).catch(() => null);
    const d = decideTarget(r && r.ok ? r.data : null);
    bb("area", "named", { said: said.slice(0, 80), named: namesATarget(said), kind: d.kind, regions: r && r.ok ? r.data.regions?.length ?? 0 : -1, pick: r && r.ok ? r.data.pick : null, label: d.kind === "one" ? d.label : undefined });
    if (d.kind === "one") {
      if (!quiet) overlay?.webContents.send("milo:area-flash", { box: screenToOverlay(toScreen(d.box)), label: d.label });
      return { box: clampRect(d.box, small.size.width, small.size.height), how: "named", label: d.label };
    }
    if (d.kind === "ask") return { ask: { question: "Which one?", options: d.options.map((o) => ({ label: o.label, box: screenToOverlay(toScreen(o.box)) })), redo: said } };
  }
  const win = windowBox(run);
  if (win) return { box: toPx(win), how: "window" };
  return { box: null, how: "screen" };
}

/** Dim everything outside the focus box (same size picture, so every coordinate still lines up). */
function dimOutside(img: Electron.NativeImage, box: ScreenRect): Electron.NativeImage {
  const { width, height } = img.getSize();
  const buf = Buffer.from(img.toBitmap());
  const x0 = Math.max(0, Math.round(box.x)), y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(width, Math.round(box.x + box.width)), y1 = Math.min(height, Math.round(box.y + box.height));
  for (let y = 0; y < height; y++) {
    const inRow = y >= y0 && y < y1;
    for (let x = 0; x < width; x++) {
      if (inRow && x >= x0 && x < x1) continue;
      const i = (y * width + x) * 4;
      buf[i] = buf[i] >> 3;
      buf[i + 1] = buf[i + 1] >> 3;
      buf[i + 2] = buf[i + 2] >> 3;
    }
  }
  return nativeImage.createFromBitmap(buf, { width, height });
}

/** The picture for the AI: downscaled, with everything but the part that matters dimmed. */
async function focusedJpeg(shot: Shot, max: number, said = "", named = true, run: PlaceRun | null = null) {
  const small = toJpeg(shot.full, max);
  const f = await focusFor(shot, small, said, named, false, run);
  if ("ask" in f) {
    overlay?.webContents.send("milo:target-ask", f.ask);
    return { ask: true as const, small };
  }
  if (!f.box) return { ask: false as const, small, how: f.how, box: null };
  const { width, height } = small.size;
  const k = small.k;
  const resized = k < 1 ? shot.full.resize({ width, height, quality: "best" }) : shot.full;
  const dimmed = dimOutside(resized, f.box);
  bb("area", "focus", { how: f.how, label: f.label });
  return { ask: false as const, small: { ...small, b64: dimmed.toJPEG(85).toString("base64") }, how: f.how, label: f.label, box: f.box };
}
const ASKED = { ok: false as const, text: "", asked: true };

// ---------- IPC -------------------------------------------------------------

// The overlay lets clicks pass through except where Milo is. The page says when the mouse is over him
// (hover), but while a file is being DRAGGED macOS sends the page no mouse moves, so a drop on the frog
// would fall through to whatever is behind him. So main also watches the cursor itself: over the frog = catchable.
let pageClickable = false;
let overFrog = false;
let frogRect: { x: number; y: number; width: number; height: number } | null = null;
let cardRect: ScreenRect | null = null; // the card with the answers (Dec 24: the wheel over it scrolled the chat behind it until he clicked Milo)
let handsBusy = 0; // while Milo clicks/types for you, his own window must never catch the click
function applyClickable() {
  if (!overlay || overlay.isDestroyed()) return;
  if (handsBusy > 0) overlay.setIgnoreMouseEvents(true, { forward: true });
  else if (pageClickable || overFrog) overlay.setIgnoreMouseEvents(false);
  else overlay.setIgnoreMouseEvents(true, { forward: true });
}
ipcMain.on("milo:set-clickable", (_e, clickable: boolean) => {
  pageClickable = !!clickable;
  applyClickable();
});
ipcMain.on("milo:frog-rect", (_e, r: { x: number; y: number; width: number; height: number }, card?: ScreenRect | null) => {
  if (card !== undefined) cardRect = card && [card.x, card.y, card.width, card.height].every((n) => Number.isFinite(n)) ? card : null;
  if (r && [r.x, r.y, r.width, r.height].every((n) => Number.isFinite(n))) frogRect = r;
});
setInterval(() => {
  if (!overlay || overlay.isDestroyed() || !frogRect || !overlay.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  const b = overlay.getBounds();
  const x = p.x - b.x;
  const y = p.y - b.y;
  const on = (r: NonNullable<typeof frogRect>, pad: number) => x >= r.x - pad && x <= r.x + r.width + pad && y >= r.y - pad && y <= r.y + r.height + pad;
  const over = on(frogRect, 8) || (!!cardRect && on(cardRect, 0));
  if (over !== overFrog) {
    overFrog = over;
    applyClickable();
  }
}, 120);

ipcMain.handle("milo:ask", (_e, history: ChatMessage[]) => askMilo(history));
// The answer streamed to the page as it's written (his voice starts on the first sentence). remember=false: an
// answer started early, noted only if the page uses it (milo:ask-used).
const earlyAsks = new Map<string, { history: ChatMessage[]; text: string }>();
const askStops = new Map<string, AbortController>();
ipcMain.handle("milo:ask-stream", async (e, id: string, history: ChatMessage[], remember?: boolean, page?: boolean) => {
  const key = String(id ?? "").slice(0, 40);
  const ctl = new AbortController();
  askStops.set(key, ctl);
  const r = await askMiloStream(Array.isArray(history) ? history : [], (piece) => e.sender.send("milo:ask-chunk", { id: key, text: piece }), remember !== false, ctl.signal, undefined, page === true).finally(() => askStops.delete(key));
  if (remember === false && r.ok) {
    earlyAsks.set(key, { history, text: r.text });
    if (earlyAsks.size > 8) earlyAsks.delete(earlyAsks.keys().next().value as string);
  }
  return r;
});
// "stop", or an early answer nobody needs (the router said it's not chat, the card was cancelled): stop paying for it
ipcMain.on("milo:ask-abort", (_e, id: string) => {
  askStops.get(String(id ?? ""))?.abort();
  earlyAsks.delete(String(id ?? ""));
});
ipcMain.on("milo:ask-used", (_e, id: string) => {
  const a = earlyAsks.get(String(id ?? ""));
  earlyAsks.delete(String(id ?? ""));
  if (a) noteChat(a.history, a.text);
});
ipcMain.handle("milo:route", (_e, text: string, ctx?: RouteCtx) => classify(String(text ?? ""), { ...(ctx && typeof ctx === "object" ? ctx : {}), convo: routeLine(convo.snapshot()) || undefined }));
// The one conversation state (convoState.ts): every turn is resolved here first ("the second one", "what about
// bio", "yes"), and the renderer tells it what it showed and did. The class list is read only when it can matter,
// and never for longer than 1.5s (a slow D2L must not hold up a reply).
ipcMain.handle("milo:convo-resolve", (_e, text: string, portal?: string, local?: boolean) => {
  const p = String(portal ?? "");
  const list = async () => {
    if (!p) return [] as Course[];
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([courses(p), new Promise<never>((_r, no) => (timer = setTimeout(() => no(new Error("slow")), 1500)))]);
    } finally {
      clearTimeout(timer);
    }
  };
  return resolveTurn(convo, String(text ?? "").slice(0, 400), list, { local: !!local }).then((r) => {
    if (r.kind !== "none") bb("convo", "resolved", { kind: r.kind, why: r.kind === "rewrite" ? r.why : undefined, options: r.kind === "clarify" ? r.options.length : undefined });
    return r;
  });
});
type ConvoNote = { portal?: string } & (
  | { type: "list"; kind: "due" | "rows"; items: { title: string; course?: string; due?: string; kind?: string }[]; total?: number; checking?: number; days?: number | null }
  | { type: "did"; what: string }
  | { type: "doc"; kind: "doc" | "worksheet" | "guide" | "paper"; title: string; url?: string }
  | { type: "item"; title: string; course?: string; due?: string });
ipcMain.on("milo:convo-note", async (_e, n: ConvoNote) => {
  if (!n || typeof n !== "object") return;
  // the radar knows classes by their short name: match them to the class store's ids (cached, no D2L call when warm)
  const ids = async (names: (string | undefined)[]) => {
    const p = String((n as { portal?: string }).portal ?? "") || lastPortal;
    const list = p && names.some(Boolean) ? await courses(p).catch(() => [] as Course[]) : [];
    return (name?: string) => list.find((c) => !!name && (c.short === name || c.name === name || c.code === name))?.id ?? null;
  };
  if (n.type === "did") convo.did(String(n.what ?? ""));
  else if (n.type === "doc") convo.focusDoc(n.kind, String(n.title ?? ""), n.url ?? null);
  else if (n.type === "list" && Array.isArray(n.items)) {
    const id = await ids(n.items.map((x) => x?.course));
    convo.showed({ kind: n.kind === "rows" ? "rows" : "due", items: n.items.map((x) => ({ title: String(x.title ?? ""), course: x.course ?? null, courseId: id(x.course), due: x.due ?? null, kind: x.kind ?? null })), total: Number(n.total) || undefined, checking: Number(n.checking) || undefined, days: n.days === null || n.days === undefined ? null : Number(n.days) });
  } else if (n.type === "item") {
    const id = await ids([n.course]);
    convo.focusItem({ title: String(n.title ?? ""), course: n.course ?? null, courseId: id(n.course), due: n.due ?? null });
  }
});

type Box = { x: number; y: number; width: number; height: number };

// The problem's patch of screen as it looked when he read it. When the page moves (a scroll, a dragged window)
// the problem is found again from a fresh screenshot, ON this Mac (src/main/pageFollow.ts): the box follows it.
// Not on screen = no box (never a box in the wrong place), and it comes back by itself.
type Region = {
  /** the problem's box when the lesson looked (points, overlay space): the parts' boxes are relative to it */
  from: Box;
  /** its box in the picture `fol` was made from (the lesson's, or a later "look again") */
  box: Box;
  /** the screenshot it was set from (the same picture and box = the same region: its state is kept) */
  src: WeakRef<object>;
  print: Buffer | null;
  fol: Follow | null;
  pxPerPt: number;
  label: string;
  request: string;
  app: string;
  last: Found | null;
  relocAt: number;
  relocs: number;
};
let lessonRegion: Region | null = null;
const recorder = new ReplayRecorder(path.join(LOG_DIR, "replay"));
function regionPrint(shot: Shot, box: Box): Buffer | null {
  try {
    const img = shot.full.getSize();
    const x = Math.max(0, Math.round((box.x + shot.workArea.x - shot.bounds.x) * shot.pxPerPt));
    const y = Math.max(0, Math.round((box.y + shot.workArea.y - shot.bounds.y) * shot.pxPerPt));
    const width = Math.min(img.width - x, Math.round(box.width * shot.pxPerPt));
    const height = Math.min(img.height - y, Math.round(box.height * shot.pxPerPt));
    if (width < 20 || height < 20) return null;
    return shot.full.crop({ x, y, width, height }).resize({ width: 64, height: 40, quality: "good" }).toBitmap();
  } catch {
    return null;
  }
}
const grayOf = (img: Electron.NativeImage): Gray => {
  const z = img.getSize();
  return toGray(img.toBitmap(), z.width, z.height);
};
/** The screenshot at the three sizes the follower uses. */
function viewsOf(shot: Shot): Views {
  const w = shot.full.getSize().width;
  return { full: grayOf(shot.full), coarse: grayOf(shot.full.resize({ width: coarseW(w), quality: "good" })), fine: grayOf(shot.full.resize({ width: fineW(w), quality: "good" })) };
}
const boxPx = (shot: Shot, box: Box) => ({ x: (box.x + shot.workArea.x - shot.bounds.x) * shot.pxPerPt, y: (box.y + shot.workArea.y - shot.bounds.y) * shot.pxPerPt, width: box.width * shot.pxPerPt, height: box.height * shot.pxPerPt });
function followOf(shot: Shot, box: Box): Follow | null {
  try {
    return startFollow(viewsOf(shot), boxPx(shot, box));
  } catch {
    return null;
  }
}
/** The lesson is about this box, seen in this picture. (null = no lesson region) */
function setRegion(shot: Shot, box: Box | null, label = "", request = ""): void {
  if (!box) return void (lessonRegion = null);
  const was = lessonRegion;
  // the same lesson, the same picture (the streamed look sets it when the problem is found, and again at the end)
  if (was && was.src.deref() === shot.full && was.box.x === box.x && was.box.y === box.y && was.box.width === box.width && was.box.height === box.height && was.from === was.box) return void (was.label ||= label);
  const r: Region = { from: box, box, src: new WeakRef(shot.full), print: regionPrint(shot, box), fol: followOf(shot, box), pxPerPt: shot.pxPerPt, label, request, app: "", last: null, relocAt: 0, relocs: 0 };
  lessonRegion = r;
  if (r.fol && recorder.on) recorder.start(grayOf(shot.full), boxPx(shot, box), shot.pxPerPt, label); // (only with MILO_RECORD=1)
  if (!r.fol) bb("lesson", "box_follow_off", { why: "no_picture" });
  else bb("lesson", "box_follow", { bands: r.fol.pieces.length - 1 }); // (0 bands = a cut-off problem can't be followed) // (a blank patch: the old moved / not moved check is used)
  // the app they are working in, never Milo himself (the tracker above looks every few seconds; the front app
  // right now is newer)
  r.app = workWindow?.app ?? "";
  void frontApp().then((a) => void (a && !MILO_APP.test(a) && (r.app = a))).catch(() => {});
}
// The main display, for the live screen feed the box follows (src/renderer/screenFeed.ts). Only its id and
// geometry: no picture is taken here.
ipcMain.handle("milo:feed-source", async () => {
  if (isPaused() || smokeOn()) return null;
  if (recorder.on) return null; // (recording for the replay tests: the screenshots are what gets recorded)
  if (process.platform === "darwin" && systemPreferences.getMediaAccessStatus("screen") !== "granted") return null;
  try {
    const display = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } });
    const src = sources.find((x) => x.display_id === String(display.id)) ?? sources[0];
    if (!src) return null;
    const { bounds, workArea, scaleFactor } = display;
    return { id: src.id, width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor), ptWidth: bounds.width, offX: workArea.x - bounds.x, offY: workArea.y - bounds.y };
  } catch {
    return null;
  }
});
// The answer tags of a homework follow the page like a lesson's box does, but with a region of their own: a lesson never
// sees it. The picture is the one the AI read, so a tag can only come where that same question is now.
let tagRegion: (Region & { words: ({ x: number; y: number; words: Words } | null)[] }) | null = null;
/** Follow the page by all its questions together (a page with little on it: by the biggest one that has enough to see),
 *  and remember the words of each. No boxes: the tags are gone, nothing is followed. */
function setTagRegion(boxes: Box[]): { ok: boolean } {
  const shot = looks.home;
  tagRegion = null;
  if (!shot || !boxes.length || !boxes.every(goodBox)) return { ok: false };
  const words = boxes.map((b) => {
    const p = patchAt(shot, boxPx(shot, b)), w = p && wordsOf(p.g);
    return p && w ? { x: p.x, y: p.y, words: w } : null;
  });
  const biggest = [...boxes].sort((p, q) => q.width * q.height - p.width * p.height);
  for (const { x, y, width, height } of [around(boxes), ...biggest]) {
    const box = { x, y, width, height }, fol = followOf(shot, box);
    if (!fol) continue;
    tagRegion = { from: box, box, src: new WeakRef(shot.full), print: null, fol, pxPerPt: shot.pxPerPt, label: "", request: "", app: "", last: null, relocAt: 0, relocs: 0, words };
    return { ok: true };
  }
  return { ok: false };
}
/** Where are the questions of the tags now, and is each of them really there? One local screenshot: no AI, nothing leaves the Mac. */
async function checkTags(): Promise<RegionReply> {
  const R = tagRegion, t0 = Date.now();
  if (!R?.fol) return SKIP;
  const cap = await captureScreen(true);
  if (tagRegion !== R || !cap.ok) return SKIP; // (nobody can tell: no tags)
  const capMs = Date.now() - t0, still = R.last?.found ? followStill(R.fol, patchOf(cap.shot, R.fol)) : null, r = still ?? follow(R.fol, viewsOf(cap.shot));
  const settled = sameFound(R.last, r);
  if (!settled) bb("sweep", r.found ? "tags_moved" : "tags_hidden", { ...(r.found ? { dy: Math.round(r.dy / R.pxPerPt), partial: r.partial } : {}), ms: Date.now() - t0 });
  R.last = r;
  const there = (q: { x: number; y: number; words: Words } | null) => !!q && r.found && areThere(q.words, patchAt(cap.shot, { x: q.x + r.dx, y: q.y + r.dy, width: q.words.w, height: q.words.h })?.g ?? null);
  return { ...regionReply(R, r, settled, Date.now() - t0 - capMs), quick: !!still, cap: capMs, ...(r.found ? { seen: R.words.map(there) } : {}) };
}
/** A piece of a screenshot; null = not wholly on it. */
function patchAt(shot: Shot, b: Box): { x: number; y: number; g: Gray } | null {
  const z = shot.full.getSize(), x = Math.round(b.x), y = Math.round(b.y), width = Math.round(b.width), height = Math.round(b.height);
  if (x < 0 || y < 0 || width < 4 || height < 4 || x + width > z.width || y + height > z.height) return null;
  return { x, y, g: grayOf(shot.full.crop({ x, y, width, height })) };
}
ipcMain.handle("milo:region-set", async (_e, box: Box | Box[], label: string, request: string) => {
  if (Array.isArray(box)) return setTagRegion(box.slice(0, 40));
  if (!goodBox(box)) return { ok: false };
  const epoch = regionEpoch;
  const cap = await captureScreen(true);
  if (!cap.ok || epoch !== regionEpoch) return { ok: false };
  setRegion(cap.shot, { x: +box.x, y: +box.y, width: +box.width, height: +box.height }, String(label ?? "").slice(0, 12), String(request ?? ""));
  return { ok: true };
});
// The lesson is over (or a new look starts): nothing is watched, and "look again" has nothing to act on.
let regionEpoch = 0; // one per clear: a region-set that was still taking its picture when the lesson changed is dropped
ipcMain.on("milo:region-clear", () => {
  regionEpoch++;
  lessonRegion = null;
  recorder.stop();
});
type RegionReply = { ok: true; moved: boolean; found: boolean; from: Box | null; to: Box | null; vis?: { top: number; bottom: number } | null; partial: boolean; settled: boolean; ms: number; skip?: boolean; quick?: boolean; cap?: number; /** the tags: is each question's own text there? */ seen?: boolean[] };
function regionReply(R: Region, r: Found, settled: boolean, ms: number): RegionReply {
  const to = r.found ? { x: R.box.x + r.dx / R.pxPerPt, y: R.box.y + r.dy / R.pxPerPt, width: R.box.width, height: R.box.height } : null;
  // what can be seen of it, top and bottom, on screen (points): boxes are drawn only inside this
  const vis = r.found && r.vis && to ? { top: to.y + r.vis.y0 / R.pxPerPt, bottom: to.y + r.vis.y1 / R.pxPerPt } : null;
  return { ok: true, moved: !r.found, found: r.found, from: R.from, to, vis, partial: r.found && r.partial, settled, ms };
}
const STILL: RegionReply = { ok: true, moved: false, found: true, from: null, to: null, partial: false, settled: true, ms: 0 };
/** Nothing to say this time (no lesson region, or "look again" just replaced it): the renderer changes nothing. */
const SKIP: RegionReply = { ...STILL, skip: true };
const sameFound = (a: Found | null, b: Found) => !!a && a.found === b.found && (!a.found || !b.found || (a.dx === b.dx && a.dy === b.dy && a.vis?.y0 === b.vis?.y0 && a.vis?.y1 === b.vis?.y1));
/** Where is the problem now? Local screenshots only: no AI, nothing leaves the Mac. */
ipcMain.handle("milo:region-check", async (_e, whose?: unknown): Promise<RegionReply> => {
  if (whose === "tags") return checkTags();
  const R = lessonRegion;
  if (!R) return SKIP;
  const t0 = Date.now();
  if (!R.fol) {
    // nothing to recognize in the patch: the old check (moved = no box)
    if (!R.print) return STILL;
    const cap = await captureScreen(true);
    if (!cap.ok) return STILL; // can't see (paused, no permission): leave the box as it is
    const moved = regionMoved(R.print, regionPrint(cap.shot, R.box));
    if (moved) bb("lesson", "region_moved", {});
    return { ...STILL, moved, found: !moved, from: R.from, to: moved ? null : R.box };
  }
  const fol = R.fol;
  const cpu0 = process.cpuUsage();
  const cost = () => {
    const c = process.cpuUsage(cpu0);
    return Math.round((c.user + c.system) / 1000); // CPU milliseconds this check used in this process
  };
  const stale = () => lessonRegion !== R || R.fol !== fol; // the lesson ended, or "look again" replaced the picture meanwhile
  // ONE screenshot per check (Dec 7, Jake's Mac: each screenshot takes about 0.3 s whatever its size, and a check
  // that took three made the box 1 to 2 s late).
  const cap = await captureScreen(true);
  if (stale()) return SKIP;
  if (!cap.ok) return R.last ? regionReply(R, R.last, true, 0) : STILL; // can't see: leave the box as it is
  const capMs = Date.now() - t0;
  // Still exactly where it was? Only the problem's own patch is read (cheap). Otherwise: a proper look.
  let r: Found | null = null;
  if (R.last?.found) {
    try {
      r = followStill(fol, patchOf(cap.shot, fol));
    } catch {
      r = null;
    }
  }
  const quick = !!r;
  r ??= follow(fol, viewsOf(cap.shot));
  if (recorder.on && !sameFound(R.last, r)) recorder.frame(grayOf(cap.shot.full), r); // (only with MILO_RECORD=1)
  const settled = sameFound(R.last, r);
  if (!settled) bb("lesson", r.found ? "box_moved" : "box_hidden", { ...(r.found ? { dx: Math.round(r.dx / R.pxPerPt), dy: Math.round(r.dy / R.pxPerPt), partial: r.partial } : { why: "not_on_screen" }), ms: Date.now() - t0, cap: capMs });
  R.last = r;
  return { ...regionReply(R, r, settled, cost()), quick, cap: capMs };
});
/** The full-size screenshot with only the problem's patch filled in (where it was found last, plus a pixel around):
 *  all the quick "still there?" question needs. */
function patchOf(shot: Shot, fol: Follow): Gray {
  const z = shot.full.getSize();
  const whole = fol.pieces[0].full;
  const x0 = Math.max(0, fol.last.x - 2), y0 = Math.max(0, fol.last.y - 2);
  const x1 = Math.min(z.width, fol.last.x + whole.w + 2), y1 = Math.min(z.height, fol.last.y + whole.h + 2);
  const out: Gray = { w: z.width, h: z.height, d: new Uint8Array(z.width * z.height) };
  if (x1 - x0 < 8 || y1 - y0 < 8) return out;
  const part = grayOf(shot.full.crop({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }));
  for (let y = 0; y < part.h; y++) out.d.set(part.d.subarray(y * part.w, (y + 1) * part.w), (y0 + y) * z.width + x0);
  return out;
}
// "Look again": the problem isn't where the Mac can find it (zoomed, resized, a different layout). ONE small call
// finds it in a fresh picture. Only ever on the student's own move (a tap, "next", "part C"): a picture of the
// screen is never sent on its own because the page changed. At most once per RELOCATE_MS.
const RELOCATE_MS = 10_000;
const RELOCATE_MAX = 12;
ipcMain.handle("milo:region-relocate", async (): Promise<{ ok: boolean; why?: string; from?: Box; to?: Box; vis?: { top: number; bottom: number } | null; changed?: boolean }> => {
  const R = lessonRegion;
  if (!R) return { ok: false, why: "no_lesson" };
  if (Date.now() - R.relocAt < RELOCATE_MS) return { ok: false, why: "too_soon" };
  if (R.relocs >= RELOCATE_MAX) return { ok: false, why: "too_many" };
  // Only the app the lesson looked at is ever photographed for this. Milo in front (they just tapped him) counts
  // as the app they were working in before the tap. Not known = no.
  const frontNow = await frontApp().catch(() => "");
  const front = MILO_APP.test(frontNow) ? (workWindow?.app ?? "") : frontNow;
  if (!R.app || !front || front !== R.app) return { ok: false, why: R.app && front ? "other_app" : "unknown_app" };
  const cap = await captureScreen(true);
  if (!cap.ok || lessonRegion !== R) return { ok: false, why: "no_screen" };
  R.relocAt = Date.now();
  R.relocs++;
  const fj = await focusedJpeg(cap.shot, 1568, R.request, false);
  const m = pxMap(cap.shot, fj.small.k);
  bb("cost", "extra_call", { why: "box_relocate", call: "locate" });
  const t0 = Date.now();
  const res = await locateProblem(fj.small.b64, fj.small.size, R.request, {}).catch(() => null);
  if (lessonRegion !== R) return { ok: false, why: "no_lesson" };
  const d = res && res.ok ? res.data : null;
  const box = d && d.found !== false && goodBox(d.target) ? m.toPt(d.target) : null;
  const label = String(d?.target_label ?? "").slice(0, 12);
  const done = (found: boolean, why: string, extra: Record<string, unknown> = {}) => void bb("lesson", "box_relocate", { found, why, ms: Date.now() - t0, ...extra });
  if (!box) return done(false, "not_found"), { ok: false, why: "not_found" };
  // the SAME problem, by its printed label. No label to go by (the lesson's or this look's): it can't be told, so
  // the boxes are not moved; the student is asked instead.
  if (R.label && label && !sameProblem({ label, target: box }, { label: R.label, box: null })) return done(false, "other_problem"), { ok: false, why: "other_problem" };
  // the same size = it only moved; the same shape = zoomed (the parts' boxes scale with it); else the page changed
  const sized = Math.abs(box.width - R.from.width) / R.from.width <= 0.03 && Math.abs(box.height - R.from.height) / R.from.height <= 0.03;
  if (!R.label || !label || (!sized && !sameShape(R.from, box))) {
    // nothing is moved or replaced: the box stays hidden until they tap "Look again" on the question
    done(true, !R.label || !label ? "no_label" : "new_layout", { changed: true });
    return { ok: true, changed: true };
  }
  // The picture is a few seconds old by now (the call took that long): where is the problem at this moment?
  const fol = followOf(cap.shot, box);
  const fresh = fol ? await captureScreen(true) : null;
  if (lessonRegion !== R) return { ok: false, why: "no_lesson" };
  const now = fol && fresh && fresh.ok ? follow(fol, viewsOf(fresh.shot)) : null;
  if (!fol || !now || !now.found) return done(false, "moved_meanwhile"), { ok: false, why: "moved_meanwhile" };
  R.box = box;
  R.print = regionPrint(cap.shot, box);
  R.fol = fol;
  R.pxPerPt = cap.shot.pxPerPt;
  R.last = now;
  done(true, "ok", { zoom: Math.round((box.width / R.from.width) * 100) });
  const reply = regionReply(R, now, true, 0);
  return { ok: true, from: R.from, to: reply.to ?? box, vis: reply.vis ?? null, changed: false };
});

// The screen, captured early: while the "Got it" card counts down, a request that will need the screen has its
// picture taken already (quietly, nothing leaves the Mac). A look within a few seconds uses it instead of waiting.
let preShot: { shot: Shot; at: number } | null = null;
// longer than the card's longest pause (4 s, listenFlow AUTO_GO_CHANGE_MS) plus a beat; an unused shot is dropped then
const PRESHOT_MS = 6000;
ipcMain.handle("milo:precapture", async () => {
  const c = await captureScreen(true);
  const mine = c.ok ? { shot: c.shot, at: Date.now() } : null;
  preShot = mine;
  if (mine) setTimeout(() => preShot === mine && (preShot = null), PRESHOT_MS + 100); // (never kept around unused)
  return { ok: c.ok };
});

// ---- "look at problem 37" before the lesson is asked for: the picture and the small locate call only ----------
// The bare ask ("teach it, or do it?") and a do-mode card's countdown run these while the student decides; the
// lesson itself (the expensive call) starts only once they have. Dropped on cancel and after PREP_MS.
type Prep = { request: string; shot: Shot; small: { b64: string; size: { width: number; height: number }; k: number }; m: ReturnType<typeof pxMap>; pointer?: { x: number; y: number }; locP: Promise<Located | null>; at: number };
let prepared: Prep | null = null;
const PREP_MS = 60_000;
const askKey = (t: string) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Start the locate call (and the "Which one?" check when no area is picked) on one picture. */
async function startLocate(shot: Shot, cursor: { x: number; y: number }, request: string): Promise<Prep> {
  // the window they're working in (or the picked area), no AI: the locate call finds the problem itself
  const fj = await focusedJpeg(shot, 1568, request, false);
  const m = pxMap(shot, fj.small.k);
  const pointer = m.pointer(cursor);
  // "Which one?" only when two windows could plausibly hold it (a local check first: the front window leaves
  // room for others). Quiet: nothing flashes. Its pick is what the locate call then looks at.
  const plausible = needsWhichCheck({ picked: !!pickedArea, front: workWindow?.box ?? null, screen: shot.bounds });
  const prep: Prep = { request, shot, small: fj.small, m, pointer, locP: Promise.resolve(null), at: Date.now() };
  prep.locP = (async (): Promise<Located | null> => {
    let small = fj.small;
    // Side by side, not one after the other (Dec 6: the box took ~5 s, half of it this check): the locate call
    // starts on the picture as it is; the "which one?" check decides whether its answer stands.
    const firstP = locateProblem(small.b64, small.size, request, { pointer });
    let r: Awaited<typeof firstP> | null = null;
    if (plausible) {
      const which = await focusFor(shot, toJpeg(shot.full, 1568), request, true, true).catch(() => null);
      if (which && "ask" in which) {
        void firstP.catch(() => {}); // (its answer is not used: he has to ask which window first)
        bb("cost", "extra_call", { why: "locate_before_ask", call: "locate" });
        return { found: false, box: null, label: "", problemText: "", parts: [], which: which.ask };
      }
      if (which && which.box && which.how === "named") {
        // the one region it picked: everything else dimmed, so the lesson looks there
        const resized = small.k < 1 ? shot.full.resize({ width: small.size.width, height: small.size.height, quality: "best" }) : shot.full;
        small = { ...small, b64: dimOutside(resized, which.box).toJPEG(85).toString("base64") };
        prep.small = small;
        const first = await firstP;
        const t = first.ok && first.data && first.data.found !== false && goodBox(first.data.target) ? first.data.target : null;
        if (inRegion(t, which.box)) r = first; // it found the problem in that region: no second look
        else {
          bb("cost", "extra_call", { why: "locate_other_region", call: "locate" });
          r = await locateProblem(small.b64, small.size, request, { pointer });
        }
      }
    }
    r ??= await firstP;
    if (!r.ok) return null;
    const d = r.data ?? ({ found: false } as ProblemFound);
    const box = d.found !== false && goodBox(d.target) ? m.toPt(d.target) : null;
    const parts = (Array.isArray(d.parts) ? d.parts : []).filter((p) => p && goodBox(p)).map((p) => ({ label: String(p.label ?? ""), starts: String(p.starts ?? ""), box: m.toPt(p) }));
    const loc = { found: !!box, box, label: String(d.target_label ?? "").slice(0, 12), problemText: String(d.problem_text ?? "").slice(0, 1500), parts };
    // what's on screen, for the class hints (suggest() used to note it before the direct path): no new AI call
    const seen = seenFromLocate(loc);
    if (seen) screenSeen.note(seen);
    return loc;
  })();
  bb("lesson", "locate_start", { which: plausible });
  return prep;
}
ipcMain.handle("milo:look-prepare", async (_e, request: string) => {
  const theirsP = theirTestNow(String(request ?? ""));
  const c = await captureScreen(true);
  if (!c.ok || (await theirsP)) return { ok: false }; // (a test of theirs: the look itself says why)
  const p = await startLocate(c.shot, screen.getCursorScreenPoint(), String(request ?? ""));
  prepared = p;
  setTimeout(() => prepared === p && (prepared = null), PREP_MS);
  const loc = await p.locP;
  if (prepared !== p) return { ok: false }; // dropped meanwhile (cancelled, or another ask)
  if (loc?.which) return { ok: false, which: true }; // (kept: the look asks "Which one?" from it, no second check)
  return loc?.box ? { ok: true, box: loc.box, label: loc.label } : { ok: false };
});
ipcMain.on("milo:look-prepare-drop", () => void (prepared = null));
/** The prepared picture and locate call for this ask, if they are still good (same words, recent, page not moved). */
async function takePrepared(request: string): Promise<Prep | null> {
  const p = prepared;
  prepared = null;
  if (!p || Date.now() - p.at > PREP_MS) return null;
  // the same ask: the same words, or the same problem by its number ("do number 5 for me" / "do number 5")
  if (askKey(p.request) !== askKey(request) && (!problemKey("", p.request) || problemKey("", p.request) !== problemKey("", request))) return null;
  // ALWAYS: has the page moved since that picture? (the problem's patch if it's known, else the whole screen; a
  // local look, no AI). Moved, or can't tell: a fresh picture instead.
  const loc = await Promise.race([p.locP, sleep(0).then(() => undefined)]);
  const wa = p.shot.workArea;
  const patch = loc?.box ?? { x: 0, y: 0, width: wa.width, height: wa.height };
  const now = await captureScreen(true);
  if (!now.ok || regionMoved(regionPrint(p.shot, patch), regionPrint(now.shot, patch))) {
    bb("lesson", "prepared_stale", {});
    return null;
  }
  return p;
}

async function freshShot(): Promise<{ ok: true; shot: Shot; early: boolean } | { ok: false; text: string }> {
  const p = preShot;
  preShot = null;
  if (p && Date.now() - p.at < PRESHOT_MS && !isPaused()) {
    lastShot = p.shot;
    return { ok: true, shot: p.shot, early: true };
  }
  const c = await captureScreen();
  return c.ok ? { ...c, early: false } : c;
}

type LookResult = { ok: true; lesson: TeachResult; box: Box | null; others: { label: string; box: Box }[]; area: boolean; label: string; plan: ReturnType<typeof planLesson> | null; cached?: boolean; streamed?: boolean } | { ok: false; text: string; asked?: boolean };
/** A real quiz or exam (theirTest.ts): every door that would answer, fill in or check what is on the screen asks here first.
 *  He asks the student once, and their word that it is practice or allowed is enough, for that one quiz (testWord.ts). The page in front is an attempt that is going on, or their own words ask him to take it. The page
 *  can't be read (another kind of app, no permission): only the words count. */
async function theirTestNow(said = "", quiet = false): Promise<{ ok: false; text: string; theirs: true } | null> {
  const w = testWord(said), asked = wordIn(said);
  if (asked) takeWord(asked);
  const no = (why: string) => (bb("their_test", "held", { why }), { ok: false as const, text: w === "no" ? THEIR_TEST : IS_IT_REAL, theirs: true as const });
  if (asksToTake(said) && !wordGiven()) return no("words");
  if (isPaused() || smokeOn()) return null;
  const read = async () => {
    const front = await frontApp().catch(() => ""), app = !front || MILO_APP.test(front) ? workWindow?.app ?? "" : front;
    if (!isBrowser(app)) return null;
    const chrome = /Google Chrome/i.test(app) && bridgeConnected();
    const tab = (chrome ? (await ext<{ url: string; title: string; active: boolean }[]>("tabs", {}, 1000).catch(() => [])).find((t) => t.active) : null) ?? (await activeTab(app).catch(() => null));
    if (!tab || !liveAttempt(tab.url, tab.title)) return null;
    // (some attempt pages have no name in their title: a practice one says so at the top of the page)
    const page = chrome ? ((await ext("snapshot", {}, 3000).catch(() => null)) as { url?: string; text?: string } | null) : null;
    const top = page?.url === tab.url ? String(page.text ?? "").trim().split("\n")[0].slice(0, 80) : "";
    if (onlyPractice(top) || onlyHomework(top)) return null;
    if (w && !asked) takeWord(w); // (they said it with this quiz in front)
    return wordFor(tab.url, Date.now(), quiet) ? (bb("their_test", "their_word", {}), null) : no("page");
  };
  let late: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([read(), new Promise<null>((ok) => (late = setTimeout(() => ok(null), 5000)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}
// Same problem, same screen, within 10 minutes: the lesson is reused (src/main/lookFast.ts).
const lookCache = new LessonCache<LookResult>();

// "Do part B for me" inside a lesson: from the problem text he already has. No screenshot is taken here.
ipcMain.handle("milo:part-do", async (_e, a: { problem?: unknown; topic?: unknown; part?: unknown; taught?: unknown; mode?: unknown }) => {
  const problem = typeof a?.problem === "string" ? a.problem : "";
  const part = typeof a?.part === "string" ? a.part.slice(0, 4) : "";
  if (problem.trim().length < 20 || !part) return { ok: false as const, why: "no_text" };
  const t0 = Date.now();
  const mode = a.mode === "teach" || a.mode === "help" ? a.mode : "do"; // (a part filled in a teach / hint lesson keeps its mode)
  const r = await doPartFromText({ problem, topic: typeof a.topic === "string" ? a.topic : "", part, taught: typeof a.taught === "string" ? a.taught : "", mode });
  if (!r.ok || !r.data?.ok || !Array.isArray(r.data.steps) || !r.data.steps.length) {
    bb("lesson", "part_do", { ok: false, part, ms: Date.now() - t0, why: r.ok ? "not_enough_text" : "ai" });
    return { ok: false as const, why: r.ok ? "not_enough_text" : "ai" };
  }
  const steps = r.data.steps.filter((s) => s && typeof s.say === "string" && s.say.trim()).slice(0, 5).map((s) => ({ say: String(s.say), write: String(s.write ?? "") }));
  const answer = String(r.data.answer ?? "");
  // Always the calculator. (Dec 8 to 9: a shortcut here let a part's answer stand on the check its lesson had
  // already passed, to save about four seconds. Three independent reviews each found wrong answers it would have
  // handed over as checked: matching sets of numbers cannot tell a right answer from a wrong one built from the
  // same numbers. It is gone. Speed for this comes from somewhere that cannot be wrong.)
  // the same calculator check a lesson gets; a mismatch means the caller looks again the full way (never a wrong answer said as checked)
  const v = await checkMath(`${a.topic ?? ""}\n${problem}\nPart ${part}:\n${steps.map((s) => s.write || s.say).join("\n")}`, answer, undefined, undefined, problem, { steps: steps.map((s) => ({ ...s, part })) }).catch(() => ({ status: "unchecked" as const }));
  bb("lesson", "part_do", { ok: v.status !== "mismatch", part, steps: steps.length, math: v.status, ms: Date.now() - t0 });
  if (v.status === "mismatch" || !steps.length) return { ok: false as const, why: "math" };
  // could not be checked (the calculator was not available): he says so, as a lesson does
  if (v.status === "unchecked") steps.push({ say: mode === "do" ? "I couldn't double-check that one with my calculator, so check the last number yourself." : "I couldn't double-check this part with my calculator, so check your last step.", write: "" });
  return { ok: true as const, steps, answer };
});
ipcMain.handle("milo:look", async (_e, mode: Mode, request: string, focus: Box | null, again?: Again | null, opts?: { stream?: boolean; snap?: boolean; run?: number } | null) => {
  // Where the mouse is right now (so "this one" means the question you're hovering).
  const cursor = screen.getCursorScreenPoint();
  const run = Number(opts?.run) || 0; // whose progress it is: two boxes picked quickly must never mix
  const theirsP = theirTestNow(String(request ?? "")); // (beside the picture: it adds no wait)
  const send = (ev: Record<string, unknown>) => overlay?.webContents.send("milo:look-progress", { ...ev, run });
  const prep = opts?.stream === true && !focus && !again ? await takePrepared(String(request ?? "")) : null;
  if (prep) lastShot = prep.shot;
  const cap = prep ? { ok: true as const, shot: prep.shot, early: true } : await freshShot();
  if (!cap.ok) return cap;
  const theirs = await theirsP;
  if (theirs) return theirs;
  send({ kind: "captured", early: cap.early });
  const { shot } = cap;
  // reuse only a plain ask: not a hovered box, not "explain it differently", not a picked area (a set of problems)
  const plain = !focus && !again && !pickedArea;
  const key = problemKey(mode, String(request ?? ""));
  if (plain) {
    const hit = lookCache.get(key, (print, box) => !regionMoved(print, regionPrint(shot, box)));
    if (hit && hit.ok) {
      bb("lesson", "reused", { mode });
      setRegion(shot, hit.box ?? null, hit.label ?? "", String(request ?? ""));
      return { ...hit, cached: true };
    }
  }
  const snap = opts?.snap === true && !focus && !again ? snapPrep(shot, String(request ?? "")) : null;
  if (snap) return lookStreamed(snap, cursor, mode, String(request ?? ""), send, true);
  const r: LookResult = plain && opts?.stream === true ? await lookStreamed(prep ?? (await startLocate(shot, cursor, String(request ?? ""))), cursor, mode, String(request ?? ""), send) : await lookFull(shot, cursor, mode, request, focus, again ?? null);
  if (plain && r.ok && r.lesson.found && r.box && !r.area) lookCache.put(key, r.box, regionPrint(shot, r.box), { ...r, cached: undefined, streamed: undefined });
  return r;
});
/** A new lesson can't be the old one: "explain it differently" and a scrolled page drop the reuse. */
ipcMain.on("milo:look-forget", () => lookCache.clear());

/** Screenshot pixels <-> overlay points, for one downscaled picture. */
function pxMap(shot: Shot, smallK: number) {
  const k = smallK * shot.pxPerPt;
  const { bounds, workArea } = shot;
  return {
    k,
    toPx: (b: Box) => ({ x: (b.x + workArea.x - bounds.x) * k, y: (b.y + workArea.y - bounds.y) * k, width: b.width * k, height: b.height * k }),
    toPt: (b: Box) => ({ x: bounds.x + b.x / k - workArea.x, y: bounds.y + b.y / k - workArea.y, width: b.width / k, height: b.height / k }),
    pointer: (cursor: { x: number; y: number }) =>
      cursor.x >= bounds.x && cursor.x <= bounds.x + bounds.width && cursor.y >= bounds.y && cursor.y <= bounds.y + bounds.height ? { x: (cursor.x - bounds.x) * k, y: (cursor.y - bounds.y) * k } : undefined,
  };
}
const goodBox = (b: unknown): b is Box => {
  const o = b as Box | null;
  return !!o && [o.x, o.y, o.width, o.height].every((n) => typeof n === "number" && Number.isFinite(n)) && o.width > 4 && o.height > 4;
};

/** Today's look: the whole lesson in one call, then the checks. (Also the fast look's fallback.) */
async function lookFull(shot: Shot, cursor: { x: number; y: number }, mode: Mode, request: string, focus: Box | null, again: Again | null): Promise<LookResult> {
  const fj = focus ? { ask: false as const, small: toJpeg(shot.full, 1568) } : await focusedJpeg(shot, 1568, String(request ?? ""));
  if (fj.ask) return ASKED;
  const small = fj.small;
  const pxPerPtSmall = small.k * shot.pxPerPt;
  const { bounds, workArea } = shot;

  // overlay points <-> screenshot pixels
  const toPx = (b: Box) => ({
    x: (b.x + workArea.x - bounds.x) * pxPerPtSmall,
    y: (b.y + workArea.y - bounds.y) * pxPerPtSmall,
    width: b.width * pxPerPtSmall,
    height: b.height * pxPerPtSmall,
  });
  const toPt = (b: Box) => ({
    x: bounds.x + b.x / pxPerPtSmall - workArea.x,
    y: bounds.y + b.y / pxPerPtSmall - workArea.y,
    width: b.width / pxPerPtSmall,
    height: b.height / pxPerPtSmall,
  });

  const onScreen =
    cursor.x >= bounds.x && cursor.x <= bounds.x + bounds.width && cursor.y >= bounds.y && cursor.y <= bounds.y + bounds.height;
  const pointer = onScreen ? { x: (cursor.x - bounds.x) * pxPerPtSmall, y: (cursor.y - bounds.y) * pxPerPtSmall } : undefined;

  const area = !focus && "how" in fj && fj.how === "picked";
  let lesson = await teachFromScreen(small.b64, small.size, mode, request, {
    pointer,
    focus: focus ? toPx(focus) : undefined,
    area,
    again: again && typeof again.previous === "string" ? { previous: again.previous, part: again.part ? String(again.part).slice(0, 2) : undefined, tries: Number(again.tries) || 1, worked: again.worked === true } : undefined,
  });
  if (!lesson.ok) return lesson;
  // Math and science checker: work the answer out in code before saying it. Wrong? Redo it with the computed value.
  const L = lesson.data;
  if (L.found && L.answer && isQuantitative(`${L.topic} ${L.steps.map((s) => s.write).join(" ")}`, L.answer)) {
    const v: MathVerdict = await checkMath(`${L.topic}. ${L.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, L.answer, small.b64, undefined, String(L.problem_text ?? ""), { steps: L.steps }).catch(() => ({ status: "unchecked" as const }));
    if (v.status === "mismatch" && v.computed) {
      const redo = await teachFromScreen(small.b64, small.size, mode, `${request}\n(A calculator check of this problem computed ${mathHint(v)}, which doesn't match the lesson or "${L.answer}". Re-work it carefully. If the calculator is right, fix your steps and answer.)`, {
        pointer,
        focus: focus ? toPx(focus) : undefined,
        area,
      });
      if (redo.ok && redo.data.found) lesson = redo;
    }
    // not confirmed (couldn't check, or the redo still disagrees): he says so, in the lesson itself (RC4)
    // the lesson as it now stands (after a redo, the new steps) is checked part by part again, with no new AI call
    const note = mathNote(v, lesson.data.answer, `${lesson.data.topic}. ${lesson.data.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, lesson.data.steps);
    if (note) lesson = { ...lesson, data: { ...lesson.data, steps: [...lesson.data.steps, note], summary: [lesson.data.summary, note.say].filter(Boolean).join(" ") } };
  }

  const t = lesson.data.target;
  const box = lesson.data.found && t ? toPt(t) : null;
  const others = (lesson.data.others ?? [])
    .filter((o) => o && o.width > 4 && o.height > 4)
    .slice(0, 30)
    .map((o) => ({ label: String(o.label).slice(0, 12), box: toPt(o) }));
  // Parts (A, B, C): kept only when they are really printed in the problem and each has its own place. Else one problem.
  let plan = box
    ? planLesson(lesson.data, box, (Array.isArray(lesson.data.parts) ? lesson.data.parts : []).filter(Boolean).map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: toPt(p) })))
    : null;
  if (plan && box && plan.order.some((v, i) => v !== i)) {
    // the model wrote the lines out of problem order: put them in A, B, C order (the notebook page shows them in this order)
    const steps = lesson.data.steps;
    lesson = { ...lesson, data: { ...lesson.data, steps: plan.order.map((i) => steps[i]) } };
    plan = planLesson(lesson.data, box, (lesson.data.parts ?? []).filter(Boolean).map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: toPt(p) })));
  }
  setRegion(shot, box, String(lesson.data.target_label ?? "").slice(0, 12), String(request ?? ""));
  if (plan) bb("lesson", "parts", { claimed: lesson.data.parts?.length ?? 0, kept: plan.parts.length, why: plan.why, again: !!again });
  return { ok: true, lesson: lesson.data, box, others, area, label: String(lesson.data.target_label ?? "").slice(0, 12), plan };
}

/** Snap and Solve: the box they drew is the place, and the picture is only what is in it. No call to find anything. */
function snapPrep(shot: Shot, request: string): Prep | null {
  const area = pickedArea?.box;
  const crop = area && snapCrop(area, shot.bounds, shot.pxPerPt, shot.full.getSize());
  if (!area || !crop) return null;
  const small = toJpeg(shot.full.crop(crop), 1400);
  const m = { ...pxMap(shot, small.k), toPt: (b: Box) => snapToPt(b, crop, small.k, shot.pxPerPt, shot.bounds, shot.workArea) };
  bb("area", "focus", { how: "snap" });
  return { request, shot, small, m, at: Date.now(), locP: Promise.resolve({ found: true, sure: true, box: screenToOverlay(area, shot.workArea), label: "", problemText: "", parts: [] }) };
}

/** The fast look: one small call finds the problem (the box goes up at once), the lesson streams beside it. */
let liveLook: AbortController | null = null;
async function lookStreamed(prep: Prep, cursor: { x: number; y: number }, mode: Mode, request: string, send: (ev: Record<string, unknown>) => void, snap = false): Promise<LookResult> {
  const { shot, small, m, pointer } = prep;
  const ctl = new AbortController();
  liveLook?.abort(); // a new look: the last one is no longer read by anyone, so it isn't written (or paid for) to the end
  liveLook = ctl;
  const { result, live } = await runFastLook<LookResult>({
    emit: (ev) => {
      // the box is up: start following the problem now (not only when the lesson ends)
      if (ev.kind === "located") setRegion(shot, ev.box, ev.label, request);
      send(ev);
    },
    locate: () => prep.locP,
    stream: async (onHead, onStep, onStepsEnd) => {
      const reader = new StepReader((h) => onHead({ ...h, ...("target" in h ? { target: goodBox(h.target) ? m.toPt(h.target) : null } : {}), ...(h.parts && h.parts.every((p) => goodBox(p.box)) ? { parts: h.parts.map((p) => ({ ...p, box: m.toPt(p.box!) })) } : { parts: undefined }) }), onStep, onStepsEnd);
      const r = await streamLesson(small.b64, small.size, mode, request, { pointer, snap }, (json) => reader.feed(json), ctl.signal);
      if (!r.ok) bb("lesson", "stream_failed", { why: ctl.signal.aborted ? "stopped" : r.text.slice(0, 80) });
      return r.ok ? r.data : null;
    },
    abort: () => ctl.abort(),
    full: async (why) => {
      if (liveLook !== ctl) return ASKED; // (replaced by a newer look: nothing more to say here)
      bb("cost", "extra_call", { why, call: "lesson" }); // (one extra lesson call at most)
      return lookFull(shot, cursor, mode, request, null, null);
    },
    whichOne: async (which) => {
      overlay?.webContents.send("milo:target-ask", which);
      return ASKED;
    },
    finish: async (raw, located) => {
      let L = raw as TeachResult;
      const extra: { say: string; write: string }[] = [];
      // the math checker, as today; he is already talking, so a fix is said as one more line, never a silent swap
      if (L.found && L.answer && isQuantitative(`${L.topic} ${L.steps.map((s) => s.write).join(" ")}`, L.answer)) {
        const v: MathVerdict = await checkMath(`${L.topic}. ${L.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, L.answer, small.b64, undefined, String(L.problem_text ?? ""), { steps: L.steps }).catch(() => ({ status: "unchecked" as const }));
        let fixed = false;
        if (v.status === "mismatch" && v.computed) {
          bb("cost", "extra_call", { why: "math_redo", call: "lesson" });
          const redo = await teachFromScreen(small.b64, small.size, mode, `${request}\n(A calculator check of this problem computed ${mathHint(v)}, which doesn't match the lesson or "${L.answer}". Re-work it carefully. If the calculator is right, fix your steps and answer.)`, { pointer });
          if (redo.ok && redo.data.found && redo.data.answer && !mathNote(v, redo.data.answer, `${redo.data.topic}. ${redo.data.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, redo.data.steps)) {
            fixed = true;
            // a slip in a part's steps (already said): name the part and write its checked value
            extra.push(fixNote(v, redo.data.answer));
            L = { ...L, answer: redo.data.answer, summary: redo.data.summary || L.summary };
          }
        }
        const note = fixed ? null : mathNote(v, L.answer, `${L.topic}. ${L.steps.map((s) => `${s.say} ${s.write}`).join(" ")}`, L.steps);
        if (note) {
          extra.push(note);
          L = { ...L, summary: [L.summary, note.say].filter(Boolean).join(" ") };
        }
      }
      const own = L.found && goodBox(L.target) ? m.toPt(L.target) : null;
      // the lesson is about the problem the box is on: the same printed label, or (no label) the same place
      const agree = !located?.box || sameProblem({ label: L.target_label, target: own }, located) || !!located.sure;
      const box = agree && located?.box ? located.box : own;
      const others = (L.others ?? []).filter((o) => o && o.width > 4 && o.height > 4).slice(0, 30).map((o) => ({ label: String(o.label).slice(0, 12), box: m.toPt(o) }));
      const plan = box ? planLesson(L, box, (Array.isArray(L.parts) ? L.parts : []).filter(Boolean).map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: m.toPt(p) }))) : null;
      const steps = [...L.steps, ...extra];
      const intro = L.intro?.trim() || (plan ? locateLine(plan) : "");
      setRegion(shot, box, String(L.target_label ?? "").slice(0, 12), request);
      if (plan) bb("lesson", "parts", { claimed: L.parts?.length ?? 0, kept: plan.parts.length, why: plan.why, again: false });
      return { result: { ok: true as const, lesson: { ...L, intro, steps }, box, others, area: snap, label: String(L.target_label ?? "").slice(0, 12), plan }, extra, agree };
    },
    log: (ev, d) => bb("lesson", ev, d),
  });
  bb("lesson", "fast_look", { live });
  // streamed = what went out live stands; otherwise the page shows this result the usual way
  return result.ok ? { ...result, streamed: live } : result;
}

// Study a whole section of the open document ("teach me lab 2", "move on", "lab 3"): find its heading (scrolling
// up or down), read all of it across screens, teach only from it. Never from memory, never another app.
let studyGen = 0; // each study run has its own number: "stop", or a newer run, ends an older one
ipcMain.handle("milo:study-stop", () => void studyGen++);
ipcMain.handle("milo:study-section", async (_e, want: Want, request: string, known: string[]) => {
  const gen = ++studyGen;
  if (await theirTestNow()) return { ok: false as const, why: "theirs", headings: [] as string[] };
  let k = 1; // screenshot pixels per point, from the latest capture
  let last = null as Shot | null;
  let focus = null as ScreenRect | null;
  const capture = async () => {
    const cap = await captureScreen();
    if (!cap.ok) throw new Error(cap.text);
    last = cap.shot;
    const fj = await focusedJpeg(cap.shot, 1568, "", false);
    const small = fj.small; // (never the "which one?" buttons here: the whole screen is fine)
    k = small.k * cap.shot.pxPerPt;
    const box = !fj.ask ? fj.box : null;
    focus = box ? { x: cap.shot.bounds.x + box.x / k, y: cap.shot.bounds.y + box.y / k, width: box.width / k, height: box.height / k } : null;
    // where the document itself starts: below a browser's toolbar and tabs (and a web app's own header)
    const browser = /chrome|safari|arc|edge|firefox|brave|opera/i.test(workWindow?.app ?? "");
    const top = box ? box.y + (browser ? 120 : 36) * k : 0;
    const bottom = box ? box.y + box.height : small.size.height;
    return { b64: small.b64, size: small.size, pane: { y: Math.round(top), height: Math.max(200, Math.round(bottom - top)) } };
  };
  const scroll = async (dyPx: number, atX?: number) => {
    handsBusy++;
    overlay?.setFocusable(false);
    overlay?.blur();
    applyClickable();
    try {
      const wa = screen.getPrimaryDisplay().workArea;
      const area = focus ?? pickedArea?.box ?? (workWindow && worthFocusing(workWindow.box, screen.getPrimaryDisplay().bounds) ? workWindow.box : null) ?? wa;
      const before = last ? thumb(last.full) : null;
      // the pointer over the document (where its headings are), not a sidebar or a chat next to it
      const x = typeof atX === "number" && last ? last.bounds.x + atX / k : area.x + area.width / 2;
      const native = await scrollAt(x, area.y + area.height * 0.55, dyPx / k);
      if (!native) await pressKeys(dyPx > 0 ? "pagedown" : "pageup");
      await sleep(600);
      const after = await captureScreen();
      return after.ok ? changed(before, thumb(after.shot.full)) : true;
    } finally {
      handsBusy = Math.max(0, handsBusy - 1);
      applyClickable();
      overlay?.setFocusable(true);
    }
  };
  try {
    const r = await teachSection(
      {
        capture,
        scroll,
        scan: (s) => scanHeadings(s.b64, s.size).catch(() => []),
        teach: (shots, section, req, next) => teachSectionAI(shots, section, req, next).catch(() => null),
        stopped: () => gen !== studyGen,
        log: (ev, data) => bb("study", ev, data),
      },
      want,
      String(request ?? "").slice(0, 600),
      Array.isArray(known) ? known.map(String).slice(0, 40) : []
    );
    if (!r.ok) return { ok: false, why: r.why, headings: r.headings };
    if (gen !== studyGen) return { ok: false, why: "stopped", headings: r.headings };
    const shot = last;
    const b = shot ? shot.bounds : { x: 0, y: 0 };
    const wa = shot ? shot.workArea : { x: 0, y: 0 };
    const h = r.heading;
    const hx = h.x ?? (focus ? (focus.x - b.x) * k : 40), hw = h.width ?? (focus ? focus.width * k : 600);
    const toPt = (x: number, y: number, w: number, ht: number) => ({ x: b.x + x / k - wa.x, y: b.y + y / k - wa.y, width: w / k, height: ht / k });
    const box = toPt(hx, Math.max(0, h.y - (h.height ?? 28) / 2 - 4), hw, (h.height ?? 28) + 8);
    track("study_section", { screens: r.screens, steps: r.lesson.steps.length, next: !!r.next });
    return {
      ok: true,
      section: r.section,
      next: r.next,
      prev: r.prev,
      headings: r.headings,
      notes: r.lesson.notes,
      box,
      lesson: { found: true, target: null, topic: r.lesson.topic, intro: r.lesson.intro, steps: r.lesson.steps, answer: "", check_question: "", summary: r.lesson.summary, others: [] } as TeachResult,
    };
  } catch (e) {
    bb("study", "failed", { error: (e as Error).message.slice(0, 120) });
    return { ok: false, why: "error", headings: [] };
  }
});

// Lock-on: zoom into a sharp crop around the first guess and find the exact edges.
ipcMain.handle("milo:refine", async (_e, box: { x: number; y: number; width: number; height: number }, topic: string) => {
  const shot = lastShot;
  if (!shot) return { ok: false, text: "no-shot" };
  const { full, pxPerPt, bounds, workArea } = shot;
  const img = full.getSize();

  // Box in full-image pixels, padded generously so the real edges are inside the crop.
  const bx = (box.x + workArea.x - bounds.x) * pxPerPt;
  const by = (box.y + workArea.y - bounds.y) * pxPerPt;
  const bw = box.width * pxPerPt;
  const bh = box.height * pxPerPt;
  const padX = Math.max(80 * pxPerPt, bw * 0.35);
  const padY = Math.max(60 * pxPerPt, bh * 0.5);
  const cx = Math.max(0, Math.floor(bx - padX));
  const cy = Math.max(0, Math.floor(by - padY));
  const cw = Math.min(img.width - cx, Math.ceil(bw + padX * 2));
  const ch = Math.min(img.height - cy, Math.ceil(bh + padY * 2));
  if (cw < 20 || ch < 20) return { ok: false, text: "tiny" };

  const crop = toJpeg(full.crop({ x: cx, y: cy, width: cw, height: ch }), 1400);
  const r = await locateInCrop(crop.b64, crop.size, topic);
  if (!r.ok) return r;
  const L = r.data;
  if (!L.found || L.width <= 4 || L.height <= 4) return { ok: false, text: "not-found" };

  // Crop pixels -> full pixels -> overlay points.
  const toFull = 1 / crop.k;
  const fx = cx + L.x * toFull;
  const fy = cy + L.y * toFull;
  return {
    ok: true,
    box: {
      x: bounds.x + fx / pxPerPt - workArea.x,
      y: bounds.y + fy / pxPerPt - workArea.y,
      width: (L.width * toFull) / pxPerPt,
      height: (L.height * toFull) / pxPerPt,
    },
  };
});


// ---------- computer control (Milo's hands) ---------------------------------------
let taskRunning = false;
let taskAbort = false;

function sendStep(step: { say: string; action: string; point?: { x: number; y: number } | null; status?: string }) {
  bb("task", "step", step);
  overlay?.webContents.send("milo:task-step", step);
  toHome("milo:task-step", step);
}

ipcMain.on("milo:task-stop", () => {
  taskAbort = true;
  forgetPlaces();
});

ipcMain.handle("milo:task", (_e, task: string) => doTask(String(task ?? "")));

// ---------- jobs: long tasks that finish (jobs.ts) ----------
let jobAbort = false;
const jobDeps: JobDeps = {
  doTask: (t) => doTask(t),
  // What's on screen now. shot:false = just read the page (fast, free); shot:true = also a screenshot.
  look: async (opts = {}) => {
    const front = await frontApp().catch(() => "");
    type El = { label?: string; value?: string; checked?: boolean; tag?: string };
    let page: { text?: string; url?: string; title?: string; canvasHeavy?: boolean; elements?: El[] } | null = null;
    if (bridgeConnected() && /Google Chrome/i.test(front)) page = await ext("snapshot", {}, 8000).catch(() => null);
    const readable = page && !page.canvasHeavy && page.text;
    let jpeg: string | undefined;
    if (opts.shot || !readable) {
      const cap = await captureScreen();
      jpeg = cap.ok ? toJpeg(cap.shot.full, 1400).b64 : undefined;
    }
    const fields = (page?.elements ?? []).filter((e) => e.label && (e.value !== undefined || e.checked !== undefined)).map((e) => ({ label: e.label!, value: e.value, checked: e.checked }));
    return { jpeg, pageText: readable ? page!.text : undefined, url: page?.url, title: page?.title, fields };
  },
  emit: (job) => {
    overlay?.webContents.send("milo:job", job);
    toHome("milo:job", job);
    logJob(job);
    // away mode: Mac stays awake while working; a notification when it's done or needs you
    awayWatch(job, () => {
      overlay?.showInactive();
      overlay?.webContents.send("milo:job", job);
    });
  },
  aborted: () => jobAbort || taskAbort,
  // starting or resuming a job clears BOTH stop flags (a leftover "stop" froze the next job)
  resetAbort: () => {
    jobAbort = false;
    taskAbort = false;
  },
};
/** Jobs land in the timeline once, when they finish or stop for the student. Web steps can't be auto-undone. */
const jobLogged = new Map<string, string>();
function logJob(job: { id: string; goal: string; status: string; summary?: string; question?: string; steps: { do: string; status: string }[] }) {
  const end = { done: "Did", needs_you: "Started (needs you)", stuck: "Got stuck on", stopped: "Stopped", failed: "Couldn't finish" }[job.status as "done"];
  if (!end) return;
  const steps = job.steps.filter((s) => s.status === "done").map((s) => `✓ ${s.do}`).join("\n");
  const e = { kind: "job" as const, title: `${end}: ${job.goal}`, detail: [job.summary || job.question, steps].filter(Boolean).join("\n\n"), noUndo: "This happened on websites, so open them to change it." };
  const prev = jobLogged.get(job.id);
  if (prev) activity.update(prev, e);
  else {
    jobLogged.set(job.id, did(e));
    track("job_end", { status: job.status, steps: job.steps.length, done_steps: job.steps.filter((x) => x.status === "done").length });
  }
}
/** Wait for a stopped action to really finish (its last click can still be landing) before starting again. */
async function waitIdle(ms = 15000) {
  const t0 = Date.now();
  while (taskRunning && Date.now() - t0 < ms) await sleep(100);
}
export const jobs = {
  start: async (goal: string, opts: { approved?: boolean } = {}) => {
    await waitIdle();
    return startJob(goal, jobDeps, opts);
  },
  resume: async (approve = false) => {
    await waitIdle();
    return resumeJob(null, jobDeps, { approve });
  },
  stop: () => {
    jobAbort = true;
    taskAbort = true;
  },
};
ipcMain.handle("milo:job-start", (_e, goal: string, opts?: { approved?: boolean }) => jobs.start(String(goal ?? ""), { approved: !!opts?.approved }));
ipcMain.handle("milo:job-resume", (_e, approve?: boolean) => jobs.resume(!!approve));
ipcMain.handle("milo:job-stop", () => jobs.stop());
// Pause Milo: really stops him (no screen, no listening, nothing running) until it's turned back on.
ipcMain.handle("milo:pause-get", () => pauseState());
ipcMain.handle("milo:pause-set", (_e, on: boolean, minutes?: number) =>
  setPause(!!on, Number(minutes) || 0, () => {
    jobs.stop();
    stopMaking();
    paperStop = true;
  })
);
ipcMain.handle("milo:job-last", () => resumable() ?? lastJob());
ipcMain.handle("milo:job-is", (_e, text: string) => isJob(String(text ?? "")));
// The student's saved details (filled into forms for them) and today's AI spend.
ipcMain.handle("milo:profile-get", () => getProfile());
ipcMain.handle("milo:profile-set", (_e, patch: Profile) => setProfile(patch ?? {}));
ipcMain.handle("milo:usage", async () => {
  const res = await backend("usage", { body: "{}", signal: AbortSignal.timeout(4000) }).catch(() => null); // (offline: what he said last)
  if (res?.ok) {
    const d = (await res.json().catch(() => null)) as { month?: unknown; left?: unknown } | null;
    noteUsage(userId(), d?.month, d?.left);
  }
  const month = monthNow(userId());
  return { ...usageToday(), ...(month ? { month } : {}) };
});
// 75%, 90% and all of this month's AI: one quiet line each, shown and not spoken, the way he shows what he is doing.
// In Aevos when that is the window they are looking at, else by Milo on the screen: never both.
function quietLine(say: string) {
  const step = { say, action: "note" };
  if (homeWin()?.isFocused() && withEnv(prefs()).newHome) toHome("milo:task-step", step);
  else if (overlay && !overlay.isDestroyed()) overlay.webContents.send("milo:task-step", step);
}
onMonthLine(quietLine);
// ---------- Google: Gmail, Calendar, Docs (sending and adding always wait for the student's yes) ----------
const gerr = (e: unknown) =>
  e instanceof GoogleNotConnected
    ? { ok: false as const, connect: true, text: googleStatus().ready ? "Connect your Google account first. Say connect Google." : "Google sign-in isn't available in this copy of Milo yet, so Calendar, Gmail and Docs can't work." }
    : { ok: false as const, text: `Google had a problem: ${(e as Error).message.slice(0, 120)}` };
ipcMain.handle("milo:google-status", async () => {
  await refreshGoogleConfig().catch(() => false);
  return googleStatus();
});
ipcMain.handle("milo:google-connect", () => googleConnect());
ipcMain.handle("milo:google-disconnect", () => {
  googleDisconnect();
  return googleStatus();
});
ipcMain.handle("milo:prefs-get", () => withEnv(prefs()));
/** Save prefs and tell every window (the new look's switch lives in the overlay's settings, its hero on Home base). */
function applyPrefs(p: Partial<Prefs>): Prefs {
  const next = withEnv(setPrefs(p ?? {}));
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("milo:prefs", next);
  return next;
}
ipcMain.handle("milo:prefs-set", (_e, p: Partial<Prefs>) => applyPrefs(p));
ipcMain.handle("milo:google-calendar", async (_e, days: number, range: string) => {
  try {
    return { ok: true, text: sayCalendar(await calendarUpcoming(Number(days) || 7), String(range || "this week")) };
  } catch (e) {
    return gerr(e);
  }
});
ipcMain.handle("milo:google-mail", async () => {
  if (!hasGmail()) return { ok: false, text: "Reading your email isn't part of the pilot yet. I can still write emails for you: say \"write an email to\" someone." };
  try {
    return { ok: true, text: sayMail(await gmailUnread(8)) };
  } catch (e) {
    return gerr(e);
  }
});
ipcMain.handle("milo:google-doc", async (_e, title: string, text?: string) => {
  try {
    const d = await docsCreate(String(title || "Untitled"), String(text ?? ""));
    void shell.openExternal(d.url);
    did({ kind: "doc", title: `Made a Google Doc: ${String(title || "Untitled")}`, link: d.url, noUndo: "Milo can't delete Google Docs. Open it and move it to the trash if you don't want it." });
    return { ok: true, text: `Made your Google Doc "${title}" and opened it.`, url: d.url, link: d.url, linkLabel: "Open doc" };
  } catch (e) {
    return gerr(e);
  }
});
/** Draft only. Sending is a separate call, after the student's yes. */
ipcMain.handle("milo:google-draft", async (_e, request: string) => {
  try {
    const r = await composeEmail(String(request));
    if (!r.ok) return { ok: false, text: r.text };
    if (!hasGmail()) {
      // pilot: no Gmail access. Milo writes it and opens it in Gmail; the student checks it and hits Send.
      const to = /@/.test(r.data.to) ? r.data.to : "";
      const url = `https://mail.google.com/mail/?view=cm&fs=1${to ? `&to=${encodeURIComponent(to)}` : ""}&su=${encodeURIComponent(r.data.subject)}&body=${encodeURIComponent(r.data.body)}`;
      try {
        await ext("new_tab", { url }, 15000);
      } catch {
        await openUrl(url).catch(() => {});
      }
      did({ kind: "email_draft", title: `Wrote an email to ${r.data.to}: "${r.data.subject}" (open in Gmail)`, link: url, noUndo: "It's open in Gmail, not sent. Close that window to throw it away.", proof: { level: "confirmed", how: "Opened it in Gmail, ready for you to check and send." } });
      track("email_compose_web", { to: !!to });
      return { ok: true, link: url, linkLabel: "Open in Gmail", to: r.data.to, subject: r.data.subject, body: r.data.body, text: `I wrote it and opened it in Gmail${to ? "" : `. Add ${r.data.to}'s address`}. Check it and hit Send when you're ready.`, opened: true };
    }
    if (!r.data.found) return { ok: false, needAddress: r.data.to, text: `I couldn't find ${r.data.to}'s email. What's their address?` };
    const d = await gmailDraft(r.data);
    draftEntries.set(d.draftId, did({ kind: "email_draft", title: `Wrote an email to ${r.data.to}: "${r.data.subject}" (in your drafts)`, link: d.link, undo: { type: "draft_delete", data: { draftId: d.draftId } } }));
    return { ok: true, draftId: d.draftId, link: d.link, linkLabel: "Open draft", to: r.data.to, subject: r.data.subject, body: r.data.body, text: `I wrote an email to ${r.data.to}, subject "${r.data.subject}". It's in your drafts. Want me to send it?` };
  } catch (e) {
    return gerr(e);
  }
});
const draftEntries = new Map<string, string>(); // draft id -> timeline entry (sending it makes it un-undoable)
// ---------- Papers: plan, real sources, written live into a Google Doc ----------
let paperRunning = false;
let paperStop = false;
// ---------- writing help on the student's REAL work: edit, cite, discuss, read ----------
const toOverlay = (ch: string, v: unknown) => {
  overlay?.webContents.send(ch, v);
  toHome(ch, v);
};
/** The Google Doc open in Chrome right now (the paper they mean). */
/** The doc they mean: any Google Doc open in any browser (every window and tab), or a doc link they copied. */
/** Google Docs, for the doc agent. */
const docIO = (id: string): DocIO => ({ read: () => docsFull(id), batch: (reqs) => docsBatch(id, reqs) });
async function openDoc(said = "", picked?: string): Promise<{ id: string; title: string } | { ask: string; docs: { id: string; title: string }[] } | null> {
  if (picked) return { id: picked, title: "your doc" };
  const r = await findDoc(said);
  if (r.doc) return { id: r.doc.id, title: r.doc.title };
  if (r.choices.length > 1) return { ask: `You have ${r.choices.length} Google Docs open. Which one?`, docs: r.choices.slice(0, 4).map((c) => ({ id: c.id, title: c.title })) };
  if (r.elsewhere) return { ask: `I can see your doc, but it's open inside ${r.elsewhere}, where I can't reach it. Open it in Chrome or Safari, or copy its link, and ask me again.`, docs: [] };
  return null;
}
const NO_DOC = "I don't see a Google Doc open in Chrome or Safari. Open your paper in Google Docs, or copy its link, then ask me again. Or add your Word file to a chat in Aevos and tell me what to change.";
let writingBusy = false;
/** "Fix my paper": read it, do the work on a copy, show it in the paper panel. Nothing is written until they accept. */
let lastPortal = "";
async function paperPropose(ask: string, read: () => Promise<{ title: string; content: import("./docEdit").DocEl[] }>, source: PaperSource, portal = "") {
  if (writingBusy) return { ok: false, text: "I'm still working on the last one. One sec." };
  writingBusy = true;
  try {
    const clip = (await clipboard.readText()).trim();
    const rubric = /\brubric\b/i.test(String(ask)) && looksLikeRubric(clip) ? clip : "";
    // the panel opens right away with the paper; the changes arrive when they're ready
    const first = await read();
    toOverlay("milo:paper-open", { title: first.title, rows: firstLook(first.content), source: source.type });
    // which D2L assignment is this paper for? (its instructions and rubric guide the work)
    const text = firstLook(first.content).map((r) => r.text).join("\n");
    toOverlay("milo:writing-live", { stage: "reading", text: "Finding your assignment in D2L…" });
    // its match is remembered by the doc, the file's full path, or a digest of the pasted text: titles repeat
    const key = source.type === "gdoc" ? source.docId : source.file ?? createHash("sha256").update(text).digest("hex");
    let unmatched: string | undefined;
    const assignment = await findAssignment(portal || lastPortal, { key, title: first.title, text }, String(ask ?? "")).catch((e) => {
      // no word when they copied the rubric: the work is checked against that
      if (!rubric) unmatched = e instanceof CouldntLook && e.why === "d2l" ? COULDNT.noAssignments : COULDNT.noPick;
      return null;
    });
    if (assignment) toOverlay("milo:writing-live", { stage: "reading", text: `Checking it against “${assignment.name}”…` });
    const r = await propose(async () => first, String(ask ?? ""), source, {
      assignment,
      unmatched,
      rubric,
      status: (t) => toOverlay("milo:writing-live", { stage: "reading", text: t }),
      rows: (rows, n) => toOverlay("milo:paper-rows", { rows, n }),
    });
    track("paper_edit", { ok: r.ok, n: r.ok && r.view ? r.view.groups.length : 0, rubric: !!rubric, source: source.type, answer: r.ok && !!r.answer });
    return r;
  } catch (e) {
    const m = (e as Error).message;
    return { ok: false, text: e instanceof GoogleNotConnected ? "Connect Google again, then ask me." : /403|404/.test(m) ? "I can't open that doc with your Google account. Make sure it's yours (or shared with you to edit)." : "Something went wrong reading the paper. Try again." };
  } finally {
    writingBusy = false;
  }
}
ipcMain.handle("milo:paper-edit", async (_e, ask: string, picked?: string, portal?: string) => {
  if (portal) lastPortal = String(portal);
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Connect Google first so I can work on your doc. Say “connect Google.”" };
  const found = await openDoc(String(ask ?? ""), typeof picked === "string" ? picked : undefined);
  if (!found) return { ok: false, text: NO_DOC };
  if ("ask" in found) return { ok: false, text: found.ask, docs: found.docs };
  return paperPropose(String(ask ?? ""), () => docsFull(found.id), { type: "gdoc", docId: found.id }, lastPortal);
});
/** A pasted paper or a Word/text file: same panel; it comes back out as a Google Doc, a Word file or copied. */
ipcMain.handle("milo:paper-edit-text", async (_e, ask: string, text: string, title?: string, portal?: string) => {
  if (portal) lastPortal = String(portal);
  const body = String(text ?? "");
  if (body.trim().split(/\s+/).length < 30) return { ok: false, text: "Paste the whole paper (or drop the file on me) and I'll work on it." };
  const sim = SimDoc.fromText(body);
  return paperPropose(String(ask ?? ""), async () => ({ title: String(title || "Your paper"), content: sim.content() }), { type: "text" });
});
ipcMain.handle("milo:paper-edit-file", async (_e, file: string, ask: string, portal?: string) => {
  if (portal) lastPortal = String(portal);
  const f = String(file ?? "");
  if (!/\.(docx?|rtf|odt|txt|md|html?)$/i.test(f) || !fs.existsSync(f)) return { ok: false, text: "I can work on Word, text and RTF files. For a Google Doc, just open it." };
  let text = "";
  try {
    text = /\.(txt|md)$/i.test(f) ? fs.readFileSync(f, "utf8") : await textOf(f);
  } catch {
    return { ok: false, text: "I couldn't open that file." };
  }
  const sim = SimDoc.fromText(text);
  return paperPropose(String(ask || "edit my paper"), async () => ({ title: path.basename(f), content: sim.content() }), { type: "text", file: f });
});
/** Tapping a change off/on: the paper with only the accepted ones. */
ipcMain.handle("milo:paper-preview", async (_e, id: string, rejected: number[]) => preview(String(id), Array.isArray(rejected) ? rejected.map(Number) : []));
/** Accept: write the accepted changes to the Google Doc (one undo takes it all back). */
ipcMain.handle("milo:paper-apply", async (_e, id: string, rejected: number[]) => {
  try {
    const r = await applyToDoc(String(id), Array.isArray(rejected) ? rejected.map(Number) : [], docIO);
    if (!r) return { ok: false, text: "That one expired. Ask me again." };
    if (!r.ok) return { ok: false, text: "Your doc changed since, so I couldn't place those changes. Ask me again and I'll redo it." };
    const actId = did({
      kind: "doc",
      title: `Worked on “${r.title}”: ${r.done.length} change${r.done.length === 1 ? "" : "s"}`,
      detail: [...new Set(r.done.map((a) => a.why).filter(Boolean))].slice(0, 12).map((w) => `• ${w}`).join("\n"),
      link: `https://docs.google.com/document/d/${r.docId}/edit`,
      undo: { type: "doc_edits", data: { docId: r.docId, edits: r.done } },
      proof: { level: "confirmed", how: `Google Docs accepted ${r.done.length} changes.` },
    });
    return { ok: true, n: r.done.length, missed: r.missed, actId };
  } catch (e) {
    return { ok: false, text: /403/.test((e as Error).message) ? "I can only read that doc, not edit it. Ask the owner for edit access, or make a copy." : "Google wouldn't take the changes. Try again in a second." };
  }
});
/** A pasted paper or a Word file, finished: a new Google Doc, a Word file, or copied. */
ipcMain.handle("milo:paper-export", async (_e, id: string, rejected: number[], to: "google" | "word" | "copy") => {
  try {
    if (to === "google" && !googleStatus().connected) return { ok: false, text: "Connect Google first, or pick Word or Copy." };
    return await exportText(String(id), Array.isArray(rejected) ? rejected.map(Number) : [], to === "word" || to === "copy" ? to : "google", { create: (t) => docsNew(t), io: docIO });
  } catch (e) {
    return { ok: false, text: `I couldn't save it: ${(e as Error).message.slice(0, 80)}` };
  }
});
/** Undo some of the edits (the card's per-edit undo) or all of them. */
ipcMain.handle("milo:paper-undo", async (_e, docId: string, edits: { find: string; replace: string; why: string }[]) => {
  try {
    const r = await undoChanges(docIO(String(docId)), Array.isArray(edits) ? (edits as Change[]) : []);
    return { ok: r.undone > 0, undone: r.undone };
  } catch {
    return { ok: false, undone: 0 };
  }
});
activity.onUndo("doc_edits", async (d) => {
  const r = await undoChanges(docIO(String(d.docId)), (d.edits as Change[]) ?? []);
  if (!r.undone && r.missed) throw new Error("the text changed since, so I couldn't find my edits");
  if (r.missed) return { text: undoneText(r.undone, r.missed) };
});
activity.onUndo("doc_cite", async (d) => {
  await undoEdits(String(d.docId), (d.edits as { find: string; replace: string; why: string }[]) ?? []);
  await removeBlock(String(d.docId), String(d.list ?? ""));
});
ipcMain.handle("milo:paper-cite", async (_e, ask: string) => {
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Connect Google first so I can add sources to your doc. Say “connect Google.”" };
  if (writingBusy) return { ok: false, text: "I'm still working on the last one. One sec." };
  const found = await openDoc(String(ask ?? ""));
  if (!found) return { ok: false, text: NO_DOC };
  if ("ask" in found) return { ok: false, text: `${found.ask} Click it so it's in front, then ask me again.` };
  const doc = found;
  writingBusy = true;
  try {
    const n = Math.max(2, Math.min(10, Number(String(ask).match(/\b(\d{1,2})\s+(?:sources|citations|references|articles)/i)?.[1] ?? 5)));
    toOverlay("milo:writing-live", { stage: "reading", text: `Reading “${doc.title}”…` });
    const r = await citePaper(doc.id, String(ask ?? ""), n, (t) => toOverlay("milo:writing-live", { stage: "searching", text: t }));
    track("paper_cite", { ok: r.ok, n: r.ok ? r.sources.length : 0, placed: r.ok ? r.placed : 0 });
    if (!r.ok) return r;
    did({
      kind: "doc",
      title: `Added ${r.sources.length} sources to “${doc.title}” (${r.style})`,
      detail: r.sources.map((s) => `• ${s.title}`).join("\n"),
      link: `https://docs.google.com/document/d/${doc.id}/edit`,
      undo: { type: "doc_cite", data: { docId: doc.id, edits: r.applied, list: r.listText } },
      proof: { level: "confirmed", how: `Each source came from a database or a page that loaded. Google Docs accepted the changes.` },
    });
    return { ...r, docId: doc.id };
  } catch (e) {
    return { ok: false, text: e instanceof GoogleNotConnected ? "Connect Google again, then ask me." : "I couldn't add sources this time. Try again." };
  } finally {
    writingBusy = false;
  }
});

// "Cite this in APA": the page open in Chrome -> one citation, copied.
ipcMain.handle("milo:cite-page", async (_e, ask: string) => {
  const tab = await activeTab("Google Chrome").catch(() => ({ url: "", title: "" }));
  if (!/^https?:/.test(tab.url)) return { ok: false, text: "Open the page or article in Chrome, then say “cite this.”" };
  const style = styleOf(String(ask ?? ""));
  const page = bridgeConnected() ? ((await ext("snapshot", { max: 6000 }, 10000).catch(() => null)) as { text?: string } | null) : null;
  type M = { title: string; authors: string[]; site: string; date: string };
  const r = await callTool<M>(
    {
      what: "paper",
      model: models.fast(),
      max_tokens: 400,
      system: "Read the start of a web page and pull out its citation details exactly as shown. Empty strings when something isn't shown. Never guess an author or date.",
      tools: [{ name: "meta", description: "Citation details.", input_schema: { type: "object", properties: { title: { type: "string" }, authors: { type: "array", items: { type: "string" } }, site: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD, YYYY-MM or YYYY" } }, required: ["title", "authors", "site", "date"] } }],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `URL: ${tab.url}\nTab title: ${tab.title}\n\n${(page?.text ?? "").slice(0, 5000)}` }],
    },
    "meta"
  );
  const m: M = r.ok ? r.data : { title: tab.title, authors: [], site: "", date: "" };
  const doi = (page?.text ?? "").match(/\b10\.\d{4,9}\/[^\s"<>]+/)?.[0];
  const line = citeLine({ kind: doi ? "article" : "web", title: m.title || tab.title, authors: m.authors ?? [], site: m.site, date: m.date, doi, url: tab.url }, style);
  await clipboard.writeText(line);
  did({ kind: "web", title: `Made a ${style} citation for “${(m.title || tab.title).slice(0, 80)}”`, detail: line, noUndo: "It's just copied to your clipboard." });
  return { ok: true, line, style };
});

// Discussion posts: drafted from the real prompt + classmates' posts, posted only on yes.
type DiscCtx = { portal: string; course: Course; topic: DTopic; posts: DPost[]; me: number | null; voice: string[]; plan: DiscPlan };
/** The draft on the card: 20 minutes, cleared when posted or closed (classResolve.draftHolder). */
const drafts = draftHolder<DiscCtx & OpenDraft>();
ipcMain.handle("milo:discussion-draft", async (_e, q: { portal: string; ask: string; change?: string; previous?: Draft; name?: string }) => {
  const portal = String(q?.portal ?? "");
  if (!portal) return { ok: false, text: "Connect your school's D2L first, then ask me." };
  try {
    // a change to the open draft, unless it names another class ("now do the psych one")
    const open = drafts.get();
    const asked = wantsReplace(String(q.ask ?? ""));
    q = { ...q, ask: asked.ask };
    const fresh = !q.change || !open || (await namesOtherClass(portal, q.change, open.course.id));
    // an open draft that isn't posted is never replaced silently: Milo asks, and only that yes replaces it
    if (fresh && open && !asked.replace) return { ok: false, text: draftReplaceAsk(convo, open.topic.name, String(q.ask)) };
    let classFrom = "";
    if (fresh) {
      // which class: named (in any words), or the draft already open, or the one open in Chrome, or the one just
      // talked about. Asks only when two or more really fit, and names them.
      const tab = await activeTab("Google Chrome").catch(() => ({ url: "", title: "" }));
      const ouInTab = Number(tab.url.match(/\/d2l\/(?:le|home)\/(?:[a-z]+\/)?(\d{4,})/)?.[1] ?? tab.url.match(/ou=(\d{4,})/)?.[1] ?? 0);
      // a fresh ask: the words, then the page, then the class just talked about (an old draft doesn't count)
      const pick = await pickD2lClass(portal, String(q.ask), drafts.context(false, Date.now(), { pageCourseId: ouInTab || null, ...classMem.context() }));
      classFrom = pick.how;
      const course = pick.course;
      bb("discussion", "class", { how: pick.how, course: course?.short ?? null, ask: pick.ask ? pick.options.map((c) => c.short) : null });
      if (!course) {
        if (pick.ask && pick.options.length) askedWhichClass(convo, pick.ask, pick.options, String(q.ask), true); // "the psych one" answers it
        return { ok: false, text: pick.ask ?? "Which class is it for?" };
      }
      toOverlay("milo:writing-live", { stage: "reading", text: `Opening ${course.short} discussions…` });
      const topics = await discussionTopics(portal, course);
      if (!topics.length) return { ok: false, text: `${course.short} doesn't have any discussion topics I can see.` };
      const me = await myUserId(portal);
      // topics they already posted in + their own past posts (to write in their voice)
      const mine = new Set<number>();
      const voice: string[] = [];
      const topicInTab = Number(tab.url.match(/discussions\/topics\/(\d+)/)?.[1] ?? 0);
      const candidates = topics.filter((t) => !t.locked).slice(0, 8);
      for (const t of candidates) {
        const ps = await topicPosts(portal, course, t).catch(() => [] as DPost[]);
        const own = ps.filter((p) => me && p.userId === me);
        if (own.some((p) => !p.parentId)) mine.add(t.topicId);
        for (const p of own) if (p.text.split(/\s+/).length > 40 && voice.length < 3) voice.push(p.text);
      }
      const named = pick.how === "named" || pick.how === "code" || pick.how === "item" ? pick.item?.title : null;
      const topic = chooseTopic(topics, mine, String(q.ask), { named, tab: topicInTab });
      if (!topic) return { ok: false, text: `I don't see an open discussion in ${course.short} right now.` };
      toOverlay("milo:writing-live", { stage: "reading", text: `Reading “${topic.name}” and your classmates' posts…` });
      const posts = await topicPosts(portal, course, topic).catch(() => [] as DPost[]);
      const plan = discussionPlan(String(q.ask ?? ""), topic.prompt, posts, me);
      bb("discussion", "plan", { course: course.short, topic: topic.name.slice(0, 60), mode: plan.mode, replies: plan.replies, target: !!plan.target, named: !!plan.named, posted: plan.posted, repliedTo: plan.repliedTo.length });
      if (plan.named && !plan.target) {
        const names = [...new Set(posts.filter((p) => p.userId !== me && !p.parentId).map((p) => p.who.split(" ")[0]))].slice(0, 6);
        return { ok: false, text: `I don't see a post from ${plan.named} in “${topic.name}”.${names.length ? ` People who posted: ${names.join(", ")}.` : " Nobody else has posted yet."}` };
      }
      if (plan.mode === "done") return { ok: false, done: true, text: `You're already done with “${topic.name}” in ${course.short}: you posted${plan.repliedTo.length ? ` and replied ${plan.repliedTo.length} time${plan.repliedTo.length > 1 ? "s" : ""}` : ""}${requirementsOf(topic.prompt).replies ? `, and it asks for ${requirementsOf(topic.prompt).replies}` : ""}.` };
      if (plan.mode === "replies" && !posts.some((p) => p.userId !== me && !p.parentId && !plan.repliedTo.includes(p.id))) return { ok: false, text: `Nobody else has posted in “${topic.name}” yet${plan.repliedTo.length ? " that you haven't already replied to" : ""}, so there's nothing to reply to. Check back later.` };
      drafts.set({ portal, course, topic, posts, me, voice, plan, courseId: course.id, topicId: topic.topicId, topicName: topic.name });
      classMem.note(course.id, topic.name, course.short);
      convo.focusDoc("draft", topic.name);
    }
    const d = drafts.get()!;
    toOverlay("milo:writing-live", { stage: "writing", text: !fresh ? "Rewriting it…" : "Writing your post…" });
    const r = await draftDiscussion({ course: d.course.name, topic: d.topic, posts: d.posts, me: d.me, voice: d.voice, ask: String(q.ask ?? ""), name: q.name, change: fresh ? undefined : q.change, previous: fresh ? undefined : q.previous, plan: d.plan });
    if ("error" in r) {
      if (fresh) drafts.clear(); // (nothing is on the card: the next ask starts over, and isn't asked about a draft that never was)
      return { ok: false, text: "I couldn't write that one. Try again." };
    }
    const req = { ...requirementsOf(d.topic.prompt), replies: d.plan.replies, ...(d.plan.mode === "replies" ? { minWords: 0 } : {}) };
    const already = d.plan.posted;
    track("discussion_draft", { replies: r.replies.length, words: r.body.split(/\s+/).length, minWords: req.minWords, voice: d.voice.length, change: !fresh });
    return { ok: true, draft: r, course: d.course.short, topic: d.topic.name, prompt: d.topic.prompt.slice(0, 600), due: d.topic.due ?? d.topic.end, req, already, repliesOnly: d.plan.mode === "replies", url: topicUrl(d.portal, d.course.id, d.topic.topicId), voice: d.voice.length > 0, classNote: guessedClassLine(classFrom, d.course.short) };
  } catch (e) {
    if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out. Sign in to D2L in Chrome and ask me again." };
    return { ok: false, text: "I couldn't open the discussion. Try again." };
  }
});
ipcMain.handle("milo:discussion-post", async (_e, q: { subject: string; body: string; replies: { parentId: number; to: string; body: string }[] }) => {
  const d = drafts.get();
  if (!d) return { ok: false, text: "Ask me to draft it again first." };
  const posted: number[] = [];
  const body = String(q.body ?? "").trim();
  const replies = (q.replies ?? []).filter((x) => String(x.body ?? "").trim()).slice(0, 5);
  if (!body && !replies.length) return { ok: false, text: "There's nothing written to post yet." };
  const open = openSpots({ body, replies });
  if (open) return { ok: false, text: spotsText(open) };
  const handOff = async (text: string) => {
    // couldn't post from here: open the topic in Chrome with the text ready to paste
    await clipboard.writeText(text);
    void ext("new_tab", { url: topicUrl(d.portal, d.course.id, d.topic.topicId) }, 15000).catch(() => shell.openExternal(topicUrl(d.portal, d.course.id, d.topic.topicId)));
  };
  if (body) {
    const main = await postToTopic(d.portal, d.course.id, d.topic, { subject: String(q.subject), html: toHtml(body) });
    if (main === "unsure") {
      await handOff(body);
      return { ok: false, pasted: true, text: "D2L didn't answer, so I can't tell if your post went up. I opened the discussion: check if it's there first. If it isn't, your post is copied, so paste it (⌘V) and post." };
    }
    if (!main) {
      await handOff(body);
      return { ok: false, pasted: true, text: "I opened the discussion and copied your post. Click “Start a new thread”, paste it (⌘V) and post." };
    }
    posted.push(main.postId);
  }
  const failed: string[] = [];
  let unsure = false; // (D2L never said: it may be there)
  for (const rp of replies) {
    const r = await postToTopic(d.portal, d.course.id, d.topic, { subject: `RE: ${String(q.subject || d.topic.name).slice(0, 140)}`, html: toHtml(rp.body), parentId: rp.parentId });
    if (r && r !== "unsure") posted.push(r.postId);
    else failed.push(rp.to), (unsure ||= r === "unsure");
  }
  if (!posted.length) {
    await handOff(replies.map((x) => `Reply to ${x.to}:\n${x.body}`).join("\n\n"));
    return { ok: false, pasted: true, text: unsure ? "D2L didn't answer, so I can't tell if your replies went up. I opened the discussion: check if they're there first. If not, they're copied for you to paste." : "I opened the discussion and copied your replies. Click Reply under each classmate's post and paste." };
  }
  // check it really landed: read the topic back and find each post
  forgetClasses();
  const back = await topicPosts(d.portal, d.course, d.topic).catch(() => null);
  const seen = back ? posted.filter((id) => back.some((p) => p.id === id)).length : -1;
  bb("discussion", "verify", { posted: posted.length, seen, failed: failed.length });
  did({
    kind: "web",
    title: `Posted in ${d.course.short}: “${d.topic.name}”${posted.length > 1 ? ` + ${posted.length - 1} repl${posted.length > 2 ? "ies" : "y"}` : ""}`,
    detail: String(q.body).slice(0, 400),
    link: topicUrl(d.portal, d.course.id, d.topic.topicId),
    undo: { type: "discussion_delete", data: { portal: d.portal, ou: d.course.id, forumId: d.topic.forumId, topicId: d.topic.topicId, ids: posted } },
    proof: postProof(posted.length, seen),
  });
  track("discussion_post", { posts: posted.length, verified: seen === posted.length });
  // done with this one: the next ask picks the next topic, in the same class
  drafts.clear();
  classMem.note(d.course.id, null, d.course.short);
  return { ok: true, posted: posted.length, verified: seen === posted.length, failed, url: topicUrl(d.portal, d.course.id, d.topic.topicId) };
});
/** Before a new draft: if one is open and not posted, the question to ask first (and it's recorded, so only that
 *  "yes" replaces it). Null when nothing is open. */
ipcMain.handle("milo:discussion-guard", (_e, ask: string) => {
  const open = drafts.get();
  return open && !wantsReplace(String(ask ?? "")).replace ? draftReplaceAsk(convo, open.topic.name, String(ask ?? "")) : null;
});
/** The draft card closed without posting: forget it, so the next ask starts fresh. */
ipcMain.handle("milo:discussion-close", () => void drafts.clear());
activity.onUndo("discussion_delete", async (d) => {
  for (const id of (d.ids as number[]) ?? []) await deletePost(String(d.portal), Number(d.ou), { forumId: Number(d.forumId), topicId: Number(d.topicId) }, Number(id));
});

// Readings -> notes, flashcards and a quiz
ipcMain.handle("milo:read-this", async (_e, q: { path?: string; ask: string; portal?: string }) => {
  const progress = (t: string) => toOverlay("milo:writing-live", { stage: "reading", text: t });
  try {
    if (q?.path) return await once("read", q, () => readThis({ file: String(q.path) }, String(q.ask ?? ""), progress));
    // what's open: a PDF in Chrome (D2L or anywhere), or a web page's text
    const tab = await activeTab("Google Chrome").catch(() => ({ url: "", title: "" }));
    const portal = String(q?.portal ?? "");
    const isPdf = /\.pdf(\?|#|$)/i.test(tab.url) || /\/content\/enforced\/|viewContent|\/d2l\/le\/content\/.*\/viewContent/i.test(tab.url);
    if (isPdf) {
      progress("Getting the file…");
      let b64: string | null = null;
      if (portal && tab.url.startsWith(new URL(/^https?:/.test(portal) ? portal : `https://${portal}`).origin)) b64 = await fileBase64(portal, tab.url, 120e6).catch(() => null);
      if (!b64) {
        const r = await fetch(tab.url, { signal: AbortSignal.timeout(30000) }).catch(() => null);
        if (r?.ok && /pdf/i.test(r.headers.get("content-type") ?? "")) b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
      }
      if (b64) return await readThis({ pdf: new Uint8Array(Buffer.from(b64, "base64")), name: tab.title || "the reading" }, String(q.ask ?? ""), progress);
    }
    const page = bridgeConnected() ? ((await ext("snapshot", { max: 400000 }, 15000).catch(() => null)) as { text?: string; title?: string } | null) : null;
    if (page?.text && page.text.length > 400) return await readThis({ text: page.text, name: page.title || tab.title }, String(q.ask ?? ""), progress);
    return { ok: false, text: "Drop the reading on me (a PDF or Word file), or open it in Chrome and say “read this.”" };
  } catch (e) {
    bb("reading", "failed", { error: (e as Error).message.slice(0, 120) });
    return { ok: false, text: "I couldn't read that. Try again." };
  }
});

ipcMain.handle("milo:paper-stop", () => (stopMaking(), (paperStop = true)));
ipcMain.handle("milo:paper", async (_e, request: string, studentName?: string) => {
  const ask = parsePaperAsk(String(request ?? ""));
  if (!ask) return { ok: false, text: "Tell me what to write, like “write a 3 page paper on the causes of World War 1.”" };
  if (!ask.topic) return { ok: false, needTopic: true, text: "Sure. What's it about?" };
  const named = classFor(String(request));
  const cls = named && [named.name, named.code].some((w) => w && String(request).toLowerCase().includes(w.toLowerCase().split(/\s+/)[0])) ? named : null;
  return paperJob(ask, cls?.name, studentName);
});
/** Write a paper into a new Google Doc, live (the student watches it appear). (Asked for room only when it can start.) */
async function paperJob(ask: PaperAsk, course?: string, studentName?: string): ReturnType<typeof paperWork> {
  if (paperRunning) return { ok: false, text: ONE_PAPER };
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Connect your Google account first so I can write it in Google Docs. Say connect Google." };
  const big = paperJobOf(ask.words);
  // (from here on it runs: a Stop while room is asked for is his, and a second press starts no second one)
  paperRunning = true;
  paperStop = false;
  try {
    // (an outline is its sources and one page)
    const r = await asJob(big.kind, ask.mode === "outline" ? 1 : big.pages, async () => (paperStop ? HALTED : paperWork(ask, course, studentName)), () => paperStop);
    return (paperStop && !r.ok ? HALTED : r) as Awaited<ReturnType<typeof paperWork>>;
  } finally {
    paperRunning = false;
  }
}
const ONE_PAPER = "I'm already writing one. Give me a minute.", HALTED = { ok: false, stopped: true, text: "Stopped." };
async function paperWork(ask: PaperAsk, course?: string, studentName?: string): Promise<{ ok: boolean; text: string; url?: string; link?: string; linkLabel?: string; connect?: boolean; stopped?: boolean }> {
  let opened = false;
  const send = (p: unknown) => {
    overlay?.webContents.send("milo:paper-progress", p);
    toHome("milo:paper-progress", p);
  };
  try {
    const r = await writePaper(ask, {
      course,
      name: studentName ? String(studentName).slice(0, 60) : undefined,
      aborted: () => paperStop,
      emit: (p) => {
        send(p);
        if (p.url && !opened) {
          opened = true;
          void ext("new_tab", { url: p.url }, 15000).catch(() => shell.openExternal(p.url!));
        }
      },
    });
    did({ kind: "doc", title: `${r.outline ? "Outlined" : "Wrote"} a ${ask.kind}: ${r.title}`, detail: `${r.words ? `${r.words} words, ` : ""}${r.sources} sources, ${ask.style}`, link: r.url, noUndo: "Milo can't delete Google Docs. Move it to the trash in Google Docs if you don't want it." });
    track("paper_done", { words: r.words, target: ask.words, sources: r.sources, style: ask.style, outline: r.outline });
    const short = r.words && r.words < ask.words * 0.8;
    return {
      ok: true,
      url: r.url,
      link: r.url,
      linkLabel: "Open paper",
      text: r.outline
        ? `Your outline for "${r.title}" is in Google Docs, with ${r.sources} sources. Want to start the intro together?`
        : `Done. "${r.title}" is in your Google Docs: about ${r.words} words, ${r.sources} real sources, ${ask.style} format${short ? ". It came out a little short, so say make it longer if you need more" : ""}. Read it over and make it yours.`,
    };
  } catch (e) {
    send({ stage: "error", text: (e as Error).message });
    if (e instanceof GoogleNotConnected) return gerr(e);
    captureError(e, "paper");
    return { ok: false, text: `I hit a problem writing it: ${(e as Error).message.slice(0, 120)}` };
  }
}
ipcMain.handle("milo:google-send", async (_e, draftId: string) => {
  try {
    await gmailSendDraft(String(draftId));
    const entry = draftEntries.get(String(draftId));
    if (entry) activity.update(entry, { kind: "email_sent", title: activity.list(300).find((x) => x.id === entry)?.title.replace(/^Wrote an email/, "Sent an email").replace(/ \(in your drafts\)$/, "") ?? "Sent an email", undo: undefined, noUndo: "Sent emails can't be unsent.", link: "https://mail.google.com/mail/u/0/#sent" });
    else did({ kind: "email_sent", title: "Sent an email", noUndo: "Sent emails can't be unsent.", link: "https://mail.google.com/mail/u/0/#sent" });
    return { ok: true, text: "Sent!", link: "https://mail.google.com/mail/u/0/#sent", linkLabel: "View in Gmail" };
  } catch (e) {
    return gerr(e);
  }
});
ipcMain.handle("milo:google-event-parse", async (_e, request: string) => {
  const r = await parseEvent(String(request)).catch((e) => ({ ok: false as const, text: (e as Error).message }));
  if (!r.ok) return { ok: false, text: r.text };
  const ev = { title: r.data.title, start: r.data.start, end: r.data.end || undefined, where: r.data.where || undefined };
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(ev.start) ? `${ev.start}T12:00` : ev.start);
  const when = isNaN(d.getTime()) ? ev.start : /^\d{4}-\d{2}-\d{2}$/.test(ev.start) ? d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : d.toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return { ok: true, ev, text: `Add "${ev.title}" on ${when}${ev.where ? ` at ${ev.where}` : ""} to your calendar?` };
});
ipcMain.handle("milo:google-event-add", async (_e, ev: { title: string; start: string; end?: string; where?: string }) => {
  try {
    const r = await calendarAdd(ev);
    did({ kind: "calendar", title: `Added "${ev.title}" to your calendar`, detail: ev.start, link: r.link || undefined, undo: r.id ? { type: "calendar_delete", data: { id: r.id } } : undefined });
    return { ok: true, text: "Added to your calendar.", link: r.link || "https://calendar.google.com/calendar/r", linkLabel: "View in Calendar" };
  } catch (e) {
    return gerr(e);
  }
});
// ---------- Welcome back: notice when the student returns after a while away (class, a nap, dinner) ----------
// The frog decides if there's anything worth saying ("While you were in class: I took your notes…").
let awayFrom: number | null = null;
function watchBack() {
  const back = () => {
    if (awayFrom == null) return;
    const ms = Date.now() - awayFrom;
    awayFrom = null;
    if (ms >= 30 * 60e3 && !isPaused()) overlay?.webContents.send("milo:back", ms);
  };
  setInterval(() => {
    const idle = powerMonitor.getSystemIdleTime();
    if (idle >= 30 * 60) awayFrom ??= Date.now() - idle * 1000;
    else if (idle < 15) back();
  }, 20e3);
  for (const ev of ["lock-screen", "suspend"] as const) powerMonitor.on(ev as "suspend", () => (awayFrom ??= Date.now()));
  for (const ev of ["unlock-screen", "resume"] as const) powerMonitor.on(ev as "resume", () => setTimeout(back, 3000));
}

// ---------- "Milo, what's next?": the week planner's calendar side ----------
ipcMain.handle("milo:week-busy", async () => {
  try {
    return { ok: true, events: await calendarBusy(8) };
  } catch (e) {
    return { ok: false, events: [], text: (e as Error).message.slice(0, 160) };
  }
});
/** Add the approved study blocks in one go. One timeline entry, one Undo for all of them. */
ipcMain.handle("milo:week-apply", async (_e, blocks: { title: string; course: string; start: number; end: number }[]) => {
  const list = (Array.isArray(blocks) ? blocks : []).slice(0, 40);
  const local = (t: number) => {
    const d = new Date(t);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const ids: string[] = [];
  let failed = 0;
  let firstError = "";
  for (const b of list) {
    try {
      const r = await calendarAdd({ title: `📚 ${String(b.title).slice(0, 120)}`, start: local(Number(b.start)), end: local(Number(b.end)), where: b.course ? String(b.course).slice(0, 80) : undefined });
      if (r.id) ids.push(r.id);
      else failed++;
    } catch (e) {
      failed++;
      firstError ||= (e as Error).message.slice(0, 160);
      if (/not connected|sign in|401|403/i.test(firstError)) break;
    }
  }
  track("week_apply", { asked: list.length, added: ids.length, failed });
  if (ids.length) {
    did({
      kind: "calendar",
      title: `Planned your week: added ${ids.length} study block${ids.length > 1 ? "s" : ""} to your calendar`,
      detail: list.slice(0, 12).map((b) => `${new Date(b.start).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}  ${b.title}`).join("\n"),
      link: "https://calendar.google.com/calendar/r/week",
      undo: { type: "calendar_delete_many", data: { ids } },
      proof: { level: "confirmed", how: `Google Calendar saved ${ids.length} of ${list.length} and gave each one an ID.${failed ? ` ${failed} didn't save.` : ""}` },
    });
  }
  return { ok: ids.length > 0, added: ids.length, failed, text: firstError };
});
// Calendar feeds (any LMS): fetched here, not in the page, so no browser blocks it.
async function fetchFeed(url: string) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { accept: "text/calendar, */*" } });
    const text = await res.text();
    if (!res.ok || !/BEGIN:VCALENDAR/.test(text)) return { ok: false as const, text: res.ok ? "That link isn't a calendar feed." : `The feed said ${res.status}.` };
    return { ok: true as const, text };
  } catch (e) {
    return { ok: false as const, text: (e as Error).message };
  }
}
ipcMain.handle("milo:feed-fetch", (_e, url: string) => fetchFeed(String(url ?? "")));
// Start an assignment: found and read in D2L's data (no clicking through Chrome), then shown to the student.
ipcMain.handle("milo:assignment-open", async (_e, q: { portal: string; title: string; course: string; show?: boolean }) => {
  try {
    const a = await openAssignment(String(q.portal), { title: String(q.title ?? ""), course: String(q.course ?? "") });
    if (!a) return { ok: false, text: `I couldn't find “${q.title}” in your D2L.` };
    if (q.show) openInChrome(a.url);
    classMem.note(a.course.id, a.name, a.course.short);
    opened = { key: `${a.course.id}|${a.name}`, a, sorted: sortedFrom(a, null), spec: null, portal: String(q.portal), want: { title: String(q.title), course: String(q.course) } };
    return { ok: true, kind: a.kind, name: a.name, course: a.course.short, due: a.due, url: a.url, text: a.text, missing: a.missing ?? [] };
  } catch (e) {
    if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out. Sign in to D2L in Chrome and try again." };
    return { ok: false, text: "I couldn't reach D2L just now." };
  }
});
// "Do it for me": what kind of work it is, then the tool made for that kind (never clicking around a site)
let opened: { key: string; a: OpenedAssignment; sorted: Sorted; spec: Spec | null; portal: string; want: { title: string; course: string } } | null = null;
ipcMain.handle("milo:assignment-route", async (_e, q: { portal: string; title: string; course: string; show?: boolean; noSyllabus?: boolean; chosen?: string }) => {
  if (isPaused()) return { ok: false, text: PAUSED_TEXT };
  try {
    const a = await openAssignment(String(q.portal), { title: String(q.title ?? ""), course: String(q.course ?? "") });
    if (!a) return { ok: false, text: `I couldn't find “${q.title}” in your D2L.` };
    if (q.show) openInChrome(a.url);
    // The instructions point somewhere Milo can't reach (the syllabus): ask for it, never guess the requirements.
    if (a.missing?.includes("syllabus") && !q.noSyllabus) {
      opened = { key: `${a.course.id}|${a.name}`, a, sorted: sortedFrom(a, null), spec: null, portal: String(q.portal), want: { title: String(q.title), course: String(q.course) } };
      return { ok: true, need: "syllabus", route: "other", name: a.name, course: a.course.short, url: a.url, text: a.text, words: 0, sources: false };
    }
    // Not sure what kind of work it is: ask the student (their tap sends the route again with `chosen`), never guess.
    const chosen = (["writing", "problems", "other"] as const).find((t) => t === q.chosen);
    const sorted = chosen ? sortedFrom(a, { type: chosen, topic: a.name, why: "you picked it" }) : await sortAssignment(a);
    if (chosen) bb("assignment", "sorted", { type: chosen, by: "student" });
    if (sorted.ask) {
      // remember nothing: the sort is only a placeholder, so assignment-write / assignment-solve must say "pick it again"
      opened = keepIfSure(sorted, { key: `${a.course.id}|${a.name}`, a, sorted, spec: null, portal: String(q.portal), want: { title: String(q.title), course: String(q.course) } });
      return { ok: true, route: "ask", ask: sorted.ask, name: a.name, course: a.course.short, url: a.url, text: a.text, words: 0, sources: false };
    }
    const spec = sorted.type === "writing" ? await buildSpec(a.text) : null;
    // going without the syllabus the instructions point to: say so in the checks the student sees at the end
    if (spec && q.noSyllabus && a.missing?.includes("syllabus")) spec.checks = [...spec.checks, "Your syllabus wasn't used: check its requirements (length, sources, format) before you turn it in"];
    opened = { key: `${a.course.id}|${a.name}`, a, sorted, spec, portal: String(q.portal), want: { title: String(q.title), course: String(q.course) } };
    return {
      ok: true,
      route: sorted.type,
      why: sorted.why,
      name: a.name,
      course: a.course.short,
      url: a.url,
      text: a.text,
      words: spec?.totalWords ?? sorted.words,
      sources: sorted.sources,
      spec: spec ? { parts: spec.parts.map((p) => ({ heading: p.heading, words: p.words })), totalWords: spec.totalWords, minSources: spec.sourceRule.minTotal, scholarly: spec.sourceRule.scholarly, choices: spec.choices, questions: spec.questions, checks: spec.checks, aiPolicy: spec.aiPolicy, usedSyllabus: !!a.usedSyllabus } : null,
    };
  } catch (e) {
    if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out. Sign in to D2L in Chrome and try again." };
    return { ok: false, text: "I couldn't reach D2L just now." };
  }
});
/** Write an assignment to its spec, saving progress after every step: a stop, a quit, a crash or Google signing
 *  out never loses work, and a resume writes only what's left. */
async function writeOpened(o: Opened, studentName: string | undefined, answers: Answers, resume: Resume): ReturnType<typeof writeWork> {
  if (paperRunning) return { ok: false, text: ONE_PAPER };
  // (from here on it runs, as in paperJob)
  paperRunning = true;
  paperStop = false;
  // what he answered is on the disk before room is asked for: with no room this month, a crash or a Stop he never answers it twice. What is
  // written already stays until something new is: the parts of this very paper, and another half written one (there is only one place)
  const before = loadPaper(), has = !!pendingOf(before)?.done, mine = has && before!.key === o.key, other = has && !mine;
  const file = { key: o.key, a: o.a, spec: o.spec, answers, studentName, state: resume ?? (mine ? before!.state : null) };
  // (one that goes on where it stopped: only what is left of it)
  const left = resume ? partsLeft(resume).reduce((n, i) => n + (resume.plan.parts[i]?.words ?? 0), 0) : o.spec.totalWords, big = paperJobOf(left);
  let begun = false;
  try {
    if (!other) savePaper(file);
    const r = (await asJob(big.kind, big.pages, async () => {
      if (paperStop) return LATER;
      begun = true;
      if (other) savePaper(file);
      return writeWork(o, studentName, answers, resume);
    }, (x) => "stopped" in x && x.stopped === true)) as Awaited<ReturnType<typeof writeWork>>;
    if (begun) {
      // it ended before one new part was written: what was half written is still the best there is, and goes back
      if (has && !resume && !r.ok && !r.useful && !pendingOf(loadPaper())?.done) {
        savePaper({ ...before!, answers: mine ? answers : before!.answers });
        if (!other) return r;
        // ("finish my paper" would now finish the other one: never offered for this)
        return r.stopped ? HALTED : r.connect ? { ok: false, connect: true, text: "Google needs you to sign in again before I can write this one. Connect Google, then ask me again." } : { ok: false, text: r.text };
      }
      return r;
    }
    if (paperStop) return other ? HALTED : LATER;
    if (other) return r; // (no room)
    return { ...r, resumable: true, noRoom: true, text: `${r.text} I kept ${mine ? "what's written, and your answers" : "your answers"}. Say “finish my paper” when there's room.` };
  } finally {
    paperRunning = false;
  }
}
const LATER = { ok: false, stopped: true, resumable: true, text: "Stopped. Say “finish my paper” whenever you want, and I'll pick up where I left off." };
type Opened = { key: string; a: OpenedAssignment; spec: Spec };
type Resume = Parameters<typeof writeToSpec>[3]["resume"];
type Wrote = { ok: boolean; text: string; url?: string; checks?: Awaited<ReturnType<typeof writeToSpec>>["checks"]; connect?: boolean; stopped?: boolean; resumable?: boolean; noRoom?: boolean; /** it isn't all he hoped for, but the student has it (bigJob.ts: not a failed job) */ useful?: true };
async function writeWork(o: Opened, studentName: string | undefined, answers: Answers, resume: Resume): Promise<Wrote> {
  let liveUrl = "";
  const send = (p: SpecProgress) => {
    overlay?.webContents.send("milo:assign-progress", p);
    toHome("milo:assign-progress", p);
    // watch it write: the doc opens the moment it exists, and isn't opened a second time at the end
    if (p.live && !liveUrl) openInChrome((liveUrl = p.live));
    if (p.stage === "done" && p.url && p.url !== liveUrl) openInChrome(p.url);
  };
  const keep = (state: Parameters<typeof savePaper>[0]["state"]) => savePaper({ key: o.key, a: o.a, spec: o.spec, answers, studentName, state });
  try {
    const r = await writeToSpec(o.a.text, o.spec, answers, { course: o.a.course.name, name: studentName ? String(studentName).slice(0, 60) : undefined, onProgress: send, aborted: () => paperStop, resume, save: keep, live: liveDoc({ create: docsNew, batch: docsBatch, read: docsFull }) });
    clearPaper();
    did({ kind: "doc", title: `Wrote ${o.a.name}`, detail: `${r.words.toLocaleString()} words, ${r.sources} sources`, link: r.url, noUndo: "Milo can't delete Google Docs. Move it to the trash in Google Docs if you don't want it." });
    track("assignment_written", { words: r.words, target: o.spec.totalWords, sources: r.sources, met: r.checks.filter((c) => c.ok).length, of: r.checks.length, holes: r.placeholders, resumed: !!resume });
    const misses = r.checks.filter((c) => !c.ok).map((c) => c.label);
    const unfinished = r.words < o.spec.totalWords * 0.9;
    const noSyl = o.spec.checks.some((c) => /syllabus wasn't used/.test(c)) ? " I didn't have your syllabus, so check its requirements before you turn it in." : "";
    return {
      ok: !unfinished,
      useful: true,
      url: r.url,
      checks: r.checks,
      text: r.notWritten.length
        ? `It's in your Google Docs, but I didn't write ${r.notWritten.length === 1 ? "one part" : `${r.notWritten.length} parts`}: ${r.notWritten.join(", ")}. Those are highlighted in yellow for you to write.${r.spots.length ? ` Your own examples go in the yellow spots in ${r.spots.join(", ")}.` : ""}${stepsLine(r.steps)}${noSyl}`
        : unfinished
          ? `I didn't finish it: ${misses.join("; ")}. What's there is in your Google Docs. Ask me again and I'll write it fresh.`
          : `Done. ${o.a.name} is in your Google Docs: ${r.words.toLocaleString()} words, ${r.sources} peer-reviewed sources, written to the instructions.${r.spots.length ? ` Your own examples go in the yellow highlighted spots in ${r.spots.join(", ")}.` : ""}${stepsLine(r.steps)}${r.unknownCites ? ` ${r.unknownCites === 1 ? "One citation isn't" : `${r.unknownCites} citations aren't`} in the reference list, highlighted for you to check.` : ""}${!r.spots.length && !r.steps && !r.unknownCites && !noSyl ? " Every requirement checks out." : ""}${noSyl} Read it over, make it yours, then turn it in on D2L.`,
    };
  } catch (e) {
    const p = pendingOf(loadPaper());
    const sofar = p && p.done ? ` ${p.done} of ${p.of} parts are written and saved.` : "";
    if (e instanceof Stopped) return { ok: false, stopped: true, resumable: true, text: `Stopped.${sofar} Say “finish my paper” whenever you want, and I'll pick up where I left off.` };
    // (all of it written and only its document is missing: that comes with the sign-in, and costs nothing more)
    if (e instanceof GoogleNotConnected) return { ok: false, connect: true, resumable: true, ...(p && p.done === p.of ? { useful: true as const } : {}), text: `${p && p.done === p.of ? "Your paper is written and saved, but" : `I saved what I'd written,${sofar ? sofar.toLowerCase() : ""} but`} Google needs you to sign in again. Connect Google and I'll finish it without starting over.` };
    return { ok: false, resumable: !!sofar, text: `I hit a problem writing it: ${(e as Error).message.slice(0, 120)}.${sofar ? `${sofar} Say “finish my paper” to pick up where I left off.` : ""}` };
  }
}
// A paper that was stopped, cut off by a quit or crash, or waiting on Google: offered back, finished without rewriting.
ipcMain.handle("milo:assignment-pending", () => (paperRunning ? null : pendingOf(loadPaper())));
ipcMain.handle("milo:assignment-discard", () => (clearPaper(), true));
ipcMain.handle("milo:assignment-resume", async () => {
  const sv = loadPaper();
  if (!sv) return { ok: false, text: "I don't have a paper in progress." };
  if (!googleStatus().connected) return { ok: false, connect: true, resumable: true, text: "Connect your Google account first, then I'll finish it. Say connect Google." };
  opened = { key: sv.key, a: sv.a, sorted: sortedFrom(sv.a, null), spec: sv.spec, portal: opened?.portal ?? "", want: { title: sv.a.name, course: sv.a.course.name } };
  return writeOpened({ key: sv.key, a: sv.a, spec: sv.spec }, sv.studentName, sv.answers, sv.state);
});
ipcMain.handle("milo:assignment-write", async (_e, studentName?: string, answers?: Answers) => {
  const o = opened;
  if (!o) return { ok: false, text: "Pick the assignment again first." };
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Connect your Google account first so I can write it in Google Docs. Say connect Google." };
  if (o.spec) return writeOpened({ key: o.key, a: o.a, spec: o.spec }, studentName, (answers ?? {}) as Answers, null);
  const s = o.sorted;
  const ask: PaperAsk = { topic: s.topic, words: s.words, style: s.style, kind: s.kind, mode: "full", brief: o.a.text, noSources: !s.sources };
  const r = await paperJob(ask, o.a.course.name, studentName);
  return r.ok ? { ...r, text: `${r.text} When you're happy with it, download it (File, Download) and turn it in on the D2L page I opened.` } : r;
});
/** Pressed twice for the very same thing: made once, and both presses get it. (Two would be two big jobs.) */
const going = new Map<string, Promise<unknown>>();
function once<T>(what: string, q: unknown, run: () => Promise<T>): Promise<T> {
  const key = `${what} ${JSON.stringify(q)}`, on = (going.get(key) as Promise<T> | undefined) ?? run().finally(() => going.delete(key));
  going.set(key, on);
  return on;
}
let solving = false;
ipcMain.handle("milo:assignment-solve", async (_e, portal: string) => {
  if (solving) return { ok: false, text: "I'm already on it. Give me a minute." };
  const o = opened;
  if (!o) return { ok: false, text: "Pick the assignment again first." };
  if (!googleStatus().connected) return { ok: false, connect: true, text: "Connect your Google account first so I can put the answers in Google Docs. Say connect Google." };
  solving = true;
  try {
    const r = await solveToDoc(String(portal), o.a, (pages, run) => asJob("homework", answeredCount(o.a.text) || undefined, run, undefined, { pages }));
    if (!r.ok) return r;
    openInChrome(r.url);
    did({ kind: "doc", title: `Answered ${o.a.name}`, detail: `${r.answered || "All"} questions, with the work shown`, link: r.url, noUndo: "Milo can't delete Google Docs. Move it to the trash in Google Docs if you don't want it." });
    const spots = r.spots ? ` ${r.spots === 1 ? "One spot needs" : `${r.spots} spots need`} you${r.highlighted ? " (highlighted in yellow)" : " (in square brackets)"}.` : "";
    return { ok: true, url: r.url, text: `Done. Every answer for ${o.a.name} is in a Google Doc with the work shown.${spots} Check it over, then put your answers in and turn it in on D2L.` };
  } catch (e) {
    if (e instanceof GoogleNotConnected) return gerr(e);
    return { ok: false, text: `I hit a problem: ${(e as Error).message.slice(0, 120)}` };
  } finally {
    solving = false;
  }
});
/** "Pick your syllabus file": kept for the class, then the assignment is read again with it. */
ipcMain.handle("milo:syllabus-pick", async () => {
  const o = opened;
  if (!o) return { ok: false, text: "Pick the assignment again first." };
  const r = await pickFiles({ title: `Your ${o.a.course.short} syllabus`, properties: ["openFile"], filters: [{ name: "Syllabus", extensions: ["pdf", "docx", "doc", "txt", "rtf", "pages", "html"] }] });
  const f = r.canceled ? null : r.filePaths[0];
  if (!f) return { ok: false, text: "" };
  try {
    const buf = fs.readFileSync(f);
    const isPdf = /\.pdf$/i.test(f) || buf.subarray(0, 4).toString() === "%PDF";
    const text = isPdf ? "" : /\.docx$/i.test(f) ? docxText(buf) : /\.txt$/i.test(f) ? buf.toString("utf8") : await textOf(f);
    if (!isPdf && text.trim().length < 300) return { ok: false, text: "I couldn't read that file. Try the PDF or Word version." };
    saveSyllabus(o.a.course.id, { title: path.basename(f), text, pdf: isPdf ? buf.toString("base64") : undefined, from: "file" });
    return { ok: true, text: `Got your ${o.a.course.short} syllabus. I'll remember it for this class.` };
  } catch (e) {
    return { ok: false, text: `I couldn't open that file: ${(e as Error).message.slice(0, 80)}` };
  }
});
/** Where Chrome is right now: "d2l" (signed in, on the class site), "signin" (a login page), or "other". */
ipcMain.handle("milo:chrome-d2l-state", async (_e, portal: string) => {
  const tab = await activeTab("Google Chrome").catch(() => ({ url: "", title: "" }));
  const host = (() => {
    try {
      return new URL(/^https?:/.test(portal) ? portal : `https://${portal}`).host;
    } catch {
      return "";
    }
  })();
  if (/okta|login|signin|sign-in|sso|saml|microsoftonline|shibboleth|cas\//i.test(tab.url)) return { state: "signin", url: tab.url };
  if (host && tab.url.includes(host) && /\/d2l\//.test(tab.url)) return { state: "d2l", url: tab.url };
  return { state: "other", url: tab.url };
});
// Grade forecaster: "what do I need on the final for a B in stats?"
const forecastDeps = {
  doTask: (t: string) => doTask(t),
  pageText: async () => (bridgeConnected() ? ((await ext("snapshot", {}, 8000).catch(() => null)) as { text?: string } | null)?.text ?? null : null),
};
ipcMain.handle("milo:forecast", (_e, q: { course: string; letter: string; exam?: string; portal?: string; fresh?: boolean }) => askForecast(q, forecastDeps));

// "Ask anything about my classes": one answer over the real D2L data (grades, feedback, quizzes, discussions,
// assignments), then whatever it needs doing: the exact "what do I need" math, or opening the page.
// In Chrome specifically (that's where Milo works), even if his extension isn't connected yet
const openInChrome = (url: string) =>
  void (bridgeConnected() ? ext("new_tab", { url }, 15000) : Promise.reject(new Error("no bridge"))).catch(() =>
    process.platform === "darwin" ? execFile("open", ["-a", "Google Chrome", url], (err) => err && void shell.openExternal(url)) : void shell.openExternal(url)
  );
ipcMain.handle("milo:classes-ask", async (_e, q: { ask: string; portal: string; fresh?: boolean }) => {
  const portal = String(q?.portal ?? "");
  const ask = String(q?.ask ?? "").trim();
  if (!portal) return { ok: false, text: "Connect your school's D2L first, then ask me about your classes." };
  const t0 = Date.now();
  try {
    const asked = await withRecentClass(portal, ask);
    let snap = await readClasses(portal, asked, { fresh: !!q.fresh });
    const all = await courses(portal).catch(() => null); // cached for 6 hours; a failed read just means the plain follow-up rule
    const turn = await syllabusTurn(portal, asked, snap, Date.now(), all ? { said: ask, all } : undefined); // a syllabus question reads the syllabus itself
    let r = await answerClasses(turn.ask, snap, Date.now(), turn.parts);
    if (r.ok && r.data.needMore && !snap.all) {
      snap = await readClasses(portal, "all classes", {});
      r = await answerClasses(turn.ask, snap);
    }
    if (!r.ok) return { ok: false, text: r.text || "I couldn't read that. Try again." };
    const a = r.data;
    const list = snap.classes.map((c) => c.course);
    const named = "course" in a.action ? a.action.course : a.course;
    const course = (named && matchCourse(named, list)) || (a.course && matchCourse(a.course, list)) || (list.length === 1 ? list[0] : null);
    let answer = a.answer;
    let url: string | undefined;
    if (a.action.kind === "forecast") {
      const f = await askForecast({ course: course?.short ?? a.action.course, letter: a.action.letter, exam: a.action.exam, portal }, forecastDeps);
      answer = f.text;
    } else if (a.action.kind === "open") {
      if (course) {
        url = d2lLinks(d2lOrigin(portal), course.id)[a.action.page];
        openInChrome(url);
      } else answer = `${answer} Which class should I open?`.trim();
    }
    if (course) classMem.note(course.id, null, course.short);
    bb("classes", "answer", { ms: Date.now() - t0, classes: snap.classes.length, all: snap.all, action: a.action.kind, rows: a.rows.length, course: course?.short ?? null, followUp: asked !== ask || turn.ask !== asked });
    track("classes_ask", { action: a.action.kind, all: snap.all, ms: Date.now() - t0 });
    return { ok: true, answer, rows: a.rows, course: course?.short ?? a.course, action: a.action, url };
  } catch (e) {
    if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out. Sign in to D2L in Chrome and ask me again." };
    bb("classes", "failed", { error: (e as Error).message.slice(0, 120) });
    return { ok: false, text: "I couldn't reach D2L just now. Try again in a second." };
  }
});
// "Help me study for my bio quiz": a practice quiz from the files that quiz covers (the real one is never touched)
ipcMain.handle("milo:quiz-prep", (_e, q: { portal: string; course?: string; quiz?: string }) => once("quiz", q, async () => {
  const portal = String(q?.portal ?? "");
  if (!portal) return { ok: false, text: "Connect your school's D2L first." };
  try {
    // no class said: the one just talked about ("help me study for the quiz" right after the calc grade)
    const recent = !q.course && !q.quiz ? (await courses(portal)).find((c) => c.id === classMem.context().recentCourseId) : undefined;
    if (recent) q = { ...q, course: recent.short };
    const want = `${q.course ?? ""} ${q.quiz ?? ""}`.trim();
    const snap = await readClasses(portal, want || "all classes");
    const now = Date.now();
    const upcoming = snap.classes.flatMap((c) => c.quizzes.filter((x) => Date.parse(x.due ?? x.end ?? "") > now).map((x) => ({ c, x }))).sort((a, b) => Date.parse(a.x.due ?? a.x.end!) - Date.parse(b.x.due ?? b.x.end!));
    const words = String(q.quiz ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 1 && !/^(quiz|the|my|next|for|in)$/.test(w));
    const inClass = (c: { course: Course }) => !q.course || matchCourse(String(q.course), [c.course]);
    const byName = words.length ? snap.classes.filter(inClass).flatMap((c) => c.quizzes.map((x) => ({ c, x }))).find(({ x }) => words.every((w) => x.name.toLowerCase().includes(w))) : null;
    const hit = byName ?? upcoming.find(({ c }) => inClass(c)) ?? null;
    const course = hit?.c.course ?? (q.course ? matchCourse(String(q.course), snap.classes.map((c) => c.course)) : null);
    if (!course) return { ok: false, text: q.course ? `I couldn't find ${q.course} in D2L.` : "Which class is the quiz for?" };
    const quiz = hit?.x ?? (q.quiz ? { name: String(q.quiz), about: "", minutes: null, due: null } : null);
    classMem.note(course.id, quiz?.name ?? null, course.short);
    // (a job from when its files are there: then it is known how many pages go along)
    const { r, used } = await prepQuiz(portal, course, quiz, () => {}, (pages, run) => asJob("practice_exam", 8, run, undefined, { pages }));
    if (!r.ok) return { ok: false, text: r.text };
    const { questions } = r.data;
    track("quiz_prep", { files: used.length, questions: questions.length, found: !!hit });
    return { ok: true, topic: r.data.topic, questions, course: course.short, quiz: quiz?.name ?? "", used };
  } catch (e) {
    if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out. Sign in to D2L in Chrome and ask me again." };
    return { ok: false, text: "I couldn't reach D2L just now. Try again in a second." };
  }
}));
ipcMain.handle("milo:final-weight", (_e, course: string, weight: number) => setFinalWeight(String(course), Number(weight)));
// Milo's own gradebook (for classes where D2L doesn't post grades)
ipcMain.handle("milo:grade-score", (_e, q: { course: string; name: string; earned: number; possible?: number }) => addScore(String(q.course), String(q.name), Number(q.earned), Number(q.possible) || 100));
ipcMain.handle("milo:grade-now", async (_e, course: string, portal?: string) => {
  // D2L's own number first (exact), then Milo's gradebook
  if (portal) {
    try {
      const list = await d2lCourses(portal);
      const c = String(course).trim() ? d2lMatch(String(course), list) : list.find((x) => x.id === classMem.context().recentCourseId) ?? null;
      if (c) classMem.note(c.id, null, c.short);
      const line = c ? await gradeAnswer(portal, c) : null; // the class store: D2L's number, or worked out from scored items
      bb("d2l", "grade_now", { course, matched: c?.short ?? null, found: !!line });
      if (line) return { ok: true, text: line };
    } catch (e) {
      bb("d2l", "grade_now_failed", { error: (e as Error).message, signin: e instanceof SignInNeeded });
      if (e instanceof SignInNeeded) return { ok: false, signin: true, text: "Your D2L sign-in ran out." };
    }
  }
  return gradeNow(String(course));
});
// D2L's calendar, read directly: everything due, every class, in about a second (no AI)
// D2L sign-in: Chrome's first (no Milo login), Milo's own second. The renderer uses these to fix a signed-out state.
ipcMain.handle("milo:d2l-check", (_e, portal: string) => d2lCheck(String(portal ?? "")));
ipcMain.handle("milo:d2l-feed-url", (_e, portal: string) => calendarFeedUrl(String(portal ?? "")).catch(() => null));
ipcMain.handle("milo:d2l-subscribe-url", (_e, portal: string) => subscribePageUrl(String(portal ?? "")).catch(() => null));
/** "Open my stats class / grades / assignments on D2L": straight to the right page, no AI needed. */
ipcMain.handle("milo:d2l-open-class", async (_e, portal: string, course: string, page: string) => {
  const p = String(portal ?? "");
  if (!p) return { ok: false, text: "Connect D2L first (Aevos, Settings)." };
  const list = await d2lCourses(p).catch(() => []);
  const c = d2lMatch(String(course ?? ""), list);
  if (!c) return { ok: false, text: list.length ? `I couldn't find a class called "${course}" in D2L.` : "I couldn't reach D2L. Sign in to D2L in Chrome first." };
  const L = d2lLinks(p.startsWith("http") ? p : `https://${p}`, c.id) as Record<string, string>;
  const url = L[String(page)] ?? L.home;
  try {
    await ext("new_tab", { url }, 15000);
  } catch {
    await openUrl(url).catch(() => {});
  }
  track("d2l_open_class", { page: String(page) });
  return { ok: true, text: `Opened ${c.name}${page && page !== "home" ? ` ${page}` : ""} on D2L.`, url };
});
ipcMain.handle("milo:d2l-open-chrome", async (_e, url: string) => {
  const u = /^https?:\/\//.test(String(url)) ? String(url) : `https://${url}`;
  try {
    await ext("new_tab", { url: u }, 15000);
    return true;
  } catch {
    await openUrl(u).catch(() => {});
    return false;
  }
});
/** This term's classes on D2L (first run shows them as they come in). */
ipcMain.handle("milo:d2l-courses", async (_e, portal: string) => {
  try {
    const list = await d2lCourses(String(portal));
    return { ok: true as const, courses: list.filter((c) => !/ Lab$/.test(c.short)).map((c) => ({ name: c.name, short: c.short })) };
  } catch (e) {
    return { ok: false as const, signin: e instanceof SignInNeeded, text: (e as Error).message };
  }
});
ipcMain.handle("milo:d2l-due", async (e, portal: string, opts?: { quick?: boolean; brief?: boolean } | null) => {
  // quick = a spoken "what's due": "Checking D2L…" within a second, and an honest answer by 3 s ("D2L is slow": the
  // read goes on, and asking again gets that same read the moment it lands). brief = the morning brief. Both are a
  // student asking: anything due within 48 h gets its turn-in status read again (classData ASK_FRESH_MS). An answer
  // with items whose status is still being read (`pending`: a quick read's deadline, or any read's status cutoff)
  // never states them as due; the full list follows on "milo:d2l-due-later" when those reads are over.
  const quick = !!opts?.quick;
  // `closing`: quizzes that only say when they close (their attempts read), apart from the due list
  const later = (whole: DueResult) => {
    schoolRead(String(portal), whole);
    const full = withoutTicked(whole);
    if (!e.sender.isDestroyed()) e.sender.send("milo:d2l-due-later", { items: full.items, covers: full.covers, pending: full.pending, ...(full.closing ? { closing: full.closing } : {}) });
  };
  // a read with no deadline (the brief, the first run, a background scan) that hits the status cutoff answers with
  // `pending` too (never stating its list as whole): its full list follows the same way
  const o = quick ? { progress: (t: string) => !e.sender.isDestroyed() && e.sender.send("milo:d2l-due-progress", t), deadlineMs: 3000, later } : opts?.brief ? { ask: true, later } : { later };
  try {
    const whole = await dueRead(String(portal), Date.now(), o), r = withoutTicked(whole); // the class store: same items and counts as every other answer
    schoolRead(String(portal), whole);
    return { ok: true as const, items: r.items, covers: r.covers, pending: r.pending, ...(r.closing ? { closing: r.closing } : {}) };
  } catch (err) {
    const text = (err as Error).message;
    return { ok: false as const, signin: err instanceof SignInNeeded, text, ...(text === SLOW_D2L ? { timeout: true as const } : {}) };
  }
});
ipcMain.handle("milo:syllabus", async (_e, course: string) => {
  // whatever's on screen: a syllabus page in Chrome (text) and/or a PDF (screenshot)
  const front = await frontApp().catch(() => "");
  const page = bridgeConnected() && /Google Chrome/i.test(front) ? ((await ext("snapshot", {}, 8000).catch(() => null)) as { text?: string } | null) : null;
  const cap = await captureScreen();
  return readSyllabus(String(course ?? ""), { pageText: page?.text && page.text.length > 200 ? page.text : undefined, jpeg: cap.ok ? toJpeg(cap.shot.full, 1568).b64 : undefined });
});
// Exam-proof mode: a practice test like the real one, from what this class covered.
ipcMain.handle("milo:exam", (_e, q: { course: string; kind?: string; extra?: string }) => once("exam", q, async () => {
  const r = await asJob("practice_exam", 10, () => makeExam(String(q?.course ?? ""), String(q?.kind ?? "exam"), String(q?.extra ?? "")).then(withQuestions), undefined, { pages: 0 });
  if (!r.ok) return { ok: false, text: r.text };
  return { ok: true, topic: r.data.topic, questions: r.data.questions };
}));
/** "Connect my calendar": take the feed link the student just copied. */
ipcMain.handle("milo:feed-connect", async (_e, given?: string) => {
  const raw = String(given || (await clipboard.readText()) || "").trim();
  const url = feedUrl(raw);
  if (!url) return { ok: false as const, reason: "no_link" as const };
  const r = await fetchFeed(url);
  return r.ok ? { ok: true as const, url, text: r.text } : { ok: false as const, reason: "bad_feed" as const, text: r.text };
});
/** One computer task, start to finish (instant commands, then the web helper, then screen mode).
 *  The job engine (jobs.ts) calls this for each step of a long task. */
let helperMissing = false; // Chrome was open and his helper never came: don't wait for it on every task (it connecting clears this)
onExtensionConnected(() => (helperMissing = false));
/** What is in front of him before he presses anything on the screen (pressGuard.ts). */
const pressDeps: GuardDeps = {
  page: async () => {
    const front = await frontApp().catch(() => "");
    if (!isBrowser(front)) return null;
    if (/Google Chrome/i.test(front) && bridgeConnected()) {
      const s = (await ext("snapshot", { max: 220 }, 3000).catch(() => null)) as WebPage | null;
      if (s?.url) return { ...s, title: s.title ?? "" };
    }
    return activeTab(front).catch(() => null);
  },
  labels: () => screenElements(400),
};
const HANDED = { ok: true as const, status: "ask" as const, text: TURN_IN_LINE };
async function doTask(task: string) {
  if (taskRunning) {
    // A new command replaces the old one (like a person would): stop it, then do this.
    taskAbort = true;
    bb("task", "replaced", { task });
    for (let i = 0; i < 40 && taskRunning; i++) await new Promise((r) => setTimeout(r, 100));
    if (taskRunning) return { ok: false, text: "I'm still finishing the last thing. Try again in a second." };
  }
  const word = wordIn(task);
  if (word) takeWord(word);
  if (asksToTake(task) && !wordGiven()) return { ok: true, status: "done", text: word === "no" ? THEIR_TEST : IS_IT_REAL, theirs: true };
  taskRunning = true;
  taskAbort = false;
  // Milo must never hold the keyboard while he works, or his typing lands in his own window.
  overlay?.setFocusable(false);
  overlay?.blur();
  globalShortcut.register("Escape", () => (taskAbort = true));
  const history: string[] = wordGiven() ? ["(The student gave their word: the quiz or test they asked about is practice, or their teacher allows AI on it. Work on that one, and never submit it.)"] : [];

  // 1) Instant commands (no AI round trip): open apps, sites, tabs, searches. Only the request itself counts:
  //    the notes a job adds below it ("the last try didn't work: close the Preview window...") are context for
  //    the AI, never commands (a note once made Milo quit Chrome and open a download).
  const quick = plan(task.split("\n")[0]);
  let newTabJustOpened = false;
  let inAddress = false; // his typing goes in the browser's address bar
  try {
    for (const q of quick.steps) {
      if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };
      sendStep({ say: q.say, action: q.kind === "app" || q.kind === "download" || q.kind === "folder" ? "open_app" : q.kind === "url" ? "open_url" : "key", point: null });
      if (q.kind === "folder") {
        await openFolder(q.folder);
        history.push(`Opened the ${q.folder} folder in Finder`);
        newTabJustOpened = false;
      } else if (q.kind === "download") {
        const name = await openLatestDownload();
        history.push(`Opened the newest download: ${name}`);
        newTabJustOpened = false;
      } else if (q.kind === "app") {
        const wasOpen = await isRunning(resolveApp(q.app)).catch(() => true); // already open = Undo must not quit it
        const real = await openApp(q.app);
        // Check it actually came to the front; if not, bring it forward once more.
        const same = (f: string) => f.toLowerCase().includes(real.toLowerCase().replace(/^(microsoft|google) /, "").split(" ")[0]);
        let front = await frontApp().catch(() => "");
        if (!same(front)) {
          await activateApp(real);
          front = await frontApp().catch(() => "");
        }
        bb("task", "verify", { kind: "open", app: real, ok: same(front), front });
        did({ kind: "app", title: `Opened ${real}`, ...(wasOpen ? { noUndo: `${real} was already open.` } : { undo: { type: "app_quit", data: { app: real } } }) });
        history.push(`Opened the ${q.app} app`);
        newTabJustOpened = false;
      } else if (q.kind === "url") {
        if (newTabJustOpened) {
          // Use the empty tab we just made instead of opening another one.
          await pressKeys("cmd+l");
          await typeText(q.url);
          await pressKeys("enter");
          await sleep(1300);
        } else {
          await openUrl(q.url);
        }
        history.push(`Opened ${q.url} in the browser`);
        newTabJustOpened = false;
      } else if (q.kind === "type") {
        await sleep(250);
        await typeText(q.text);
        history.push(`Typed "${q.text.slice(0, 80)}"`);
        newTabJustOpened = false;
      } else if (q.kind === "quit") {
        const real = await quitApp(q.app);
        const still = await isRunning(real);
        bb("task", "verify", { kind: "quit", app: real, ok: !still });
        // Never claim it closed when it didn't (usually a "save changes?" box is holding it open).
        if (still) throw new Error(`${real.replace(/^Google |^Microsoft /, "")} is still open. It might be asking you to save something.`);
        history.push(`Closed the ${q.app} app`);
        newTabJustOpened = false;
      } else {
        if (q.browser) await ensureBrowser();
        // Keys go to the app you mean: make the browser the active app first (not just its window).
        const fr = await frontApp().catch(() => "");
        if (q.browser && fr) await activateApp(fr);
        if (await keyHeld(q.keys, inAddress, pressDeps)) {
          taskRunning = false;
          overlay?.setFocusable(true);
          globalShortcut.unregister("Escape");
          return HANDED;
        }
        inAddress = toAddress(q.keys, inAddress);
        await pressKeys(q.keys);
        history.push(`Pressed ${q.keys} (${q.say})`);
        newTabJustOpened = q.keys === "cmd+t";
        await sleep(q.keys === "cmd+n" ? 450 : 150);
      }
    }
  } catch (err) {
    taskRunning = false;
    overlay?.setFocusable(true);
    globalShortcut.unregister("Escape");
    return { ok: false, text: (err as Error).message };
  }
  if (quick.steps.length) {
    // Hand the rest back to the renderer: it decides if it's homework ("…and solve the problem")
    // or more computer work ("…and write a poem").
    taskRunning = false;
    overlay?.setFocusable(true);
    globalShortcut.unregister("Escape");
    return { ok: true, status: "quick", text: "", rest: quick.rest, did: history };
  }

  let lastClick: { x: number; y: number } | null = null; // screen point of the previous action if it was a click
  let typeTarget: { x: number; y: number } | null = null; // last place he clicked (to refocus before typing)
  const repeats = new Repeats(); // catches loops ("open Chrome", "open Chrome", "open Chrome"...); reading on is not one
  let scrolledFrom: Thumb | null = null; // the screen before his last scroll
  let webTried = false;
  try {
    // 2) Web tasks with the Chrome extension: read the page and use real elements (fast, no screenshots).
    const inApp = appRoad(task); // "Opened the ChatGPT app", and the rest is about that app: not a second copy in the browser
    const webby = !inApp && WEBBY.test(task);
    /** The browser road: null = it isn't the way (or no longer), so the screen road goes on. */
    const web = async (late = false): Promise<{ ok: boolean; status?: string; text: string; replayed?: boolean; unsure?: boolean; theirs?: boolean } | null> => {
      webTried = true; // once per task: a page he can't read there is the screen's from then on
      const wa = screen.getPrimaryDisplay().workArea;
      bb("task", "web_mode", { task });
      const w = await runWebTask(
        task,
        history,
        (st) => sendStep({ say: st.say, action: st.action, point: st.screenPt ? { x: st.screenPt.x - wa.x, y: st.screenPt.y - wa.y } : null }),
        () => taskAbort,
        pressKeys,
        late
      );
      if (w.status === "done" || w.status === "ask" || w.status === "stopped") return { ok: true, status: w.status, text: w.text, replayed: "replayed" in w ? !!w.replayed : false, ...("unsure" in w && w.unsure ? { unsure: true } : {}) };
      // a sign-in, 2-step code or "are you human" check: the student's part
      if (w.status === "blocked") return { ok: true, status: "blocked", text: w.text };
      if (w.status === "theirs") return { ok: true, status: "done", text: w.text, theirs: true };
      if (w.status === "error") return { ok: false, text: w.text };
      if (w.status === "need_screen" && w.history !== history) history.splice(0, history.length, ...w.history); // what he learned there goes on here
      bb("task", "web_mode_handoff_to_screen", { why: w.text });
      return null;
    };
    const front = await frontApp().catch(() => "");
    let inChrome = /Google Chrome/i.test(front);
    if (webby && !inChrome && (bridgeConnected() || !helperMissing)) {
      sendStep({ say: "Opening Chrome", action: "open_app", point: null });
      try {
        await openApp("Google Chrome");
        history.push("Opened Google Chrome");
        inChrome = true;
      } catch {
        helperMissing = true; // no Chrome on this Mac: the screen road works with any browser
      }
    }
    if (inChrome && webby && !bridgeConnected() && !helperMissing) {
      // Chrome wakes his helper a moment after it opens: look again before taking the slow road
      const t0 = Date.now();
      await helperSoon(() => bridgeConnected() || taskAbort);
      if (!taskAbort) helperMissing = !bridgeConnected();
      bb("task", "helper_wait", { ok: !helperMissing, ms: Date.now() - t0 });
    }
    if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };
    if (bridgeConnected() && inChrome) {
      const w = await web();
      if (w) return w;
    }

    // 3) Screen mode: look at a screenshot, plan several steps, do them back to back, look again.
    for (let round = 0; round < 16; round++) {
      if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };
      if (webby && !webTried && round && bridgeConnected() && /Google Chrome/i.test(await frontApp().catch(() => ""))) {
        const w = await web(true); // his helper woke up late: the fast road from here on
        if (w) return w;
      }
      const cap = await captureScreen();
      if (!cap.ok) return cap;
      const { shot } = cap;
      const now = screenThumb(shot.full);
      const still = sameScreen(scrolledFrom, now); // his last scroll moved nothing
      scrolledFrom = null;
      const small = toJpeg(shot.full, 1568);
      const k = small.k * shot.pxPerPt; // screenshot px per screen point
      const r = await nextActions(small.b64, small.size, task, history);
      if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };
      if (!r.ok) return r;
      // a test they are taking: he can go somewhere else from here, and nothing more
      if (r.data.some((a) => !["open_app", "open_url", "wait"].includes(a.action)) && (await theirTestNow())) return { ok: true, status: "done", text: IS_IT_REAL, theirs: true };
      bb("task", "plan", { round, steps: r.data.map((a) => `${a.action}${a.keys ? " " + a.keys : ""}${a.app ? " " + a.app : ""}${a.text && a.action === "type" ? " \"" + a.text.slice(0, 30) + "\"" : ""}`) });

      for (let si = 0; si < r.data.length; si++) {
        const a = r.data[si];
        if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };
        // Screen point (for the click) and overlay point (for Milo to hop to).
        const screenPt =
          a.x !== undefined && a.y !== undefined ? { x: shot.bounds.x + a.x / k, y: shot.bounds.y + a.y / k } : null;
        const overlayPt = screenPt ? { x: screenPt.x - shot.workArea.x, y: screenPt.y - shot.workArea.y } : null;

        const noted = noteLine(a.note);
        if (noted) history.push(noted);
        if (a.action === "done") return { ok: true, status: "done", text: a.text || a.say || "Done." };
        if (a.action === "ask") return { ok: true, status: "ask", text: a.text || a.say || "Should I go ahead?" };

        // Don't repeat the exact same action from the last round: it already happened. (Reading on down a page is fine.)
        const turn = repeats.next(a, still);
        if (turn === "stuck") return { ok: false, text: "I got stuck repeating myself, so I stopped. Can you say it a bit differently?" };
        if (turn === "end") {
          history.push(END_OF_PAGE);
          break;
        }
        if (turn === "skip") {
          history.push(`(You just did "${a.action}${a.app ? " " + a.app : ""}" already and it worked. Don't repeat it; do the next step or a different approach.)`);
          break;
        }

        // Don't click the same spot twice in a row: the first click already worked.
        if ((a.action === "click" || a.action === "double_click") && screenPt && lastClick &&
            Math.hypot(screenPt.x - lastClick.x, screenPt.y - lastClick.y) < 25) {
          history.push("(Skipped a repeat click on the same spot: it's already selected. Do the next thing, e.g. type.)");
          lastClick = null;
          continue;
        }

        sendStep({ say: a.say, action: a.action, point: overlayPt });
        if (overlayPt) await sleep(260); // a quick hop so you can see where he's about to click
        if (taskAbort) return { ok: true, status: "stopped", text: "Stopped!" };

        overlay?.setIgnoreMouseEvents(true, { forward: true }); // never click on Milo himself
        lastClick = a.action === "click" || a.action === "double_click" ? screenPt : null;
        let changesScreen = false;
        switch (a.action) {
          case "open_app":
            if (!a.app) throw new Error("No app name");
            history.push(`Opened ${await openApp(a.app)} (it's now in front with a window)`);
            changesScreen = true;
            break;
          case "open_url":
            if (!a.url || !/^https?:\/\//.test(a.url)) throw new Error("Bad URL");
            await openUrl(a.url);
            history.push(`Opened ${a.url}`);
            changesScreen = true;
            break;
          case "click":
          case "double_click":
            if (!screenPt) throw new Error("Click without a point");
            {
              const held = await clickHeld(screenPt, [a.target ?? "", a.say ?? ""].filter(Boolean), pressDeps);
              if (held?.why === "turn_in" || (held && !TRY_OK.test(task))) {
                bb("task", "graded_press_held", { why: held.why, words: held.words.slice(0, 40) });
                return held.why === "turn_in" ? HANDED : { ok: true, status: "ask", text: TRY_LINE(held.words) };
              }
            }
            inAddress = false;
            await click(screenPt.x, screenPt.y, a.action === "double_click" ? 2 : 1);
            typeTarget = screenPt;
            history.push(`${a.action === "click" ? "Clicked" : "Double-clicked"} at (${a.x}, ${a.y}): ${a.say}`);
            await sleep(180);
            break;
          case "type": {
            sendStep({ say: a.say, action: "typing", point: null });
            // If Milo's own window somehow has the keyboard, click the box again before typing.
            const front = await frontApp();
            if (/^(Electron|Milo)$/i.test(front) && typeTarget) {
              await click(typeTarget.x, typeTarget.y);
              await sleep(200);
            }
            // (a line break typed key by key is Enter: on a school page the words go in whole)
            if (/[\r\n]/.test(a.text ?? "") && !inAddress && (await pressDeps.page().then((p) => !!p && schoolPage(p.url, p.title), () => false))) await typeText(a.text ?? "", true);
            else await typeText(a.text ?? "");
            history.push(`Typed "${(a.text ?? "").slice(0, 80)}"`);
            break;
          }
          case "key":
            if (await keyHeld(a.keys ?? "enter", inAddress, pressDeps)) return bb("task", "graded_key_held", {}), HANDED;
            inAddress = toAddress(a.keys ?? "", inAddress);
            await pressKeys(a.keys ?? "");
            history.push(`Pressed ${a.keys}`);
            changesScreen = /^(enter|return|cmd\+(t|n|w|l|tab)|cmd\+shift\+t|ctrl\+tab)$/i.test((a.keys ?? "").trim());
            await sleep(changesScreen ? 500 : 120);
            break;
          case "scroll":
            await pressKeys(a.direction === "up" ? "pageup" : "pagedown");
            scrolledFrom = now;
            history.push(`Scrolled ${a.direction ?? "down"}`);
            changesScreen = true;
            break;
          case "wait":
            await sleep(1000);
            history.push("Waited");
            break;
        }
        if (changesScreen) {
          // Keyboard-only steps after it (type the URL, press enter, cmd+n...) don't depend on where things
          // are on screen, so keep going. Anything that clicks a spot needs a fresh look first.
          const rest = r.data.slice(si + 1);
          if (rest.length && rest.every((x) => ["type", "key", "wait", "done", "ask"].includes(x.action))) {
            await sleep(a.action === "open_app" || a.action === "open_url" ? 900 : 450);
            continue;
          }
          break; // the rest of the plan was made for the old screen: look again
        }
      }
      await sleep(300); // let the screen settle before the next look
    }
    return { ok: true, status: "done", text: COULDNT.ranOut, unsure: true };
  } catch (err) {
    return { ok: false, text: (err as Error).message };
  } finally {
    taskRunning = false;
    overlay?.setFocusable(true);
    globalShortcut.unregister("Escape");
  }
}

// ---------- worksheet sweep -------------------------------------------------------------
// Where each question of this run is on the page (samePlace.ts), told how Milo moves it (scroll-page, scroll-top, Next).
// The pictures stay in this Mac's memory and are dropped by a new run, Stop, or 2 minutes after the last look.
const places = new PlaceMemory();
type PlaceRun = { id: string; found: boolean; typed: boolean; over: AbortController /* cancels its first read when the run is over */; win: RunWindow | null; /** sharp pictures of the screens, by look, when the whole homework is read at once */ pics?: Map<number, Promise<{ jpeg: string }> | null>; hw?: Homework; /** the big job it is, once it has room (bigJob.ts) */ job?: BigJob; /** room is being asked for: asked once, whoever needs it */ asking?: Promise<NoRoom | undefined>; /** he has answers of it already */ got?: true; /** there was no room to go on: these words, for the rest of it */ short?: string; /** what its first look showed (askRoom) */ seen?: Seen };
/** The window of a homework run, screen points: chosen in its first look (chooseFor), gone with the run. `id` null = the list
 *  of windows does not know it: then all is as if there was no list. `at` = over the questions, when they are not in the
 *  window he works in and there is no list. */
type RunWindow = { box: ScreenRect; at?: Point; id: number | null; listed?: ScreenRect /* its box in the list */; under?: number[] /* the windows that lay on it from the start: they cover nothing */; list: Win[] /* as last told */; ask: boolean /* wait for a new one before the first scroll */; asking?: Promise<void> | null };
type Point = { x: number; y: number };
let placeRun: PlaceRun | null = null;
let placeTimer: ReturnType<typeof setTimeout> | null = null;
/** `how` it went. Nobody said: it was stopped (Stop, another run, he does something else now). */
function forgetPlaces(how: How = "stopped") {
  if (placeTimer) clearTimeout(placeTimer);
  void placeRun?.job?.end(how).then((back) => back && quietLine(back));
  placeRun?.over.abort();
  placeTimer = placeRun = null;
  places.end();
  looks.end();
}
/** Nothing happened for 2 minutes: every picture goes. With answers there already it was no failure, he only left it. */
function keepPlaces() {
  if (placeTimer) clearTimeout(placeTimer);
  placeTimer = placeRun && setTimeout(() => forgetPlaces(placeRun?.got || placeRun?.hw?.solved ? "done" : "failed"), 2 * 60_000);
}
/** The screen in grays, for placing questions. Red and blue weigh differently, so a red line never looks like a blue one. */
function placeGray(img: Electron.NativeImage): Gray {
  const { width: w, height: h } = img.getSize();
  const bgra = img.toBitmap(), d = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < d.length; i += 4, j++) d[j] = (bgra[i] + 5 * bgra[i + 1] + 2 * bgra[i + 2]) >> 3;
  return { w, h, d };
}

/** The questions of one reading, for the page (points over the screen) and for their places (`placed`, pixels). `k` = the
 *  AI's pixels per point, `shrunk` = the AI's pixels per pixel of the picture. */
function sweepItems(data: { questions: SweepItem[]; more_below: boolean; next_button?: { x: number; y: number }; scroll_area?: ScreenRect }, { bounds, workArea, pxPerPt }: Shot, shrunk: number, show: boolean) {
  const k = shrunk * pxPerPt;
  const bottom = workArea.y + workArea.height - 70; // a box this close to the edge is often half hidden: do it after scrolling
  const toOverlay = (x: number, y: number) => ({ x: bounds.x + x / k - workArea.x, y: bounds.y + y / k - workArea.y });
  const questions = (data.questions ?? []).filter((q) => q && q.box && q.answer);
  const items = questions.map((q) => {
    const tl = toOverlay(q.box.x, q.box.y);
    const hasPt = q.input?.kind !== "none" && q.input?.x !== undefined && q.input?.y !== undefined;
    const inOverlay = hasPt ? toOverlay(q.input.x!, q.input.y!) : null;
    return {
      label: String(q.label ?? "").slice(0, 8),
      work: q.work ?? "",
      answer: q.answer,
      box: { x: tl.x, y: tl.y, width: q.box.width / k, height: q.box.height / k },
      kind: hasPt ? q.input.kind : "none",
      point: inOverlay, // overlay coords (for Milo to hop to)
      screen: hasPt ? { x: bounds.x + q.input.x! / k, y: bounds.y + q.input.y! / k } : null, // for the click
      later: hasPt && bounds.y + q.input.y! / k > bottom,
      ...(show && typeof q.printed === "boolean" ? { printed: q.printed } : {}),
    } as SweptItem;
  });
  const placed = questions.map((q, i) => ({ label: items[i].label, answer: String(items[i].answer), printed: items[i].printed, box: { x: q.box.x / shrunk, y: q.box.y / shrunk, width: q.box.width / shrunk, height: q.box.height / shrunk } }));
  const nb = data.next_button;
  const sa = data.scroll_area;
  return {
    placed,
    reply: {
      ok: true as const,
      items,
      more: !!data.more_below,
      next: nb && typeof nb.x === "number" ? { x: bounds.x + nb.x / k, y: bounds.y + nb.y / k } : undefined,
      // a quiz inside a frame with its own scrollbar (D2L): scroll THAT, by its own size
      area: sa && typeof sa.height === "number" ? { x: bounds.x + sa.x / k, y: bounds.y + sa.y / k, width: sa.width / k, height: sa.height / k } : undefined,
    },
  };
}
type SweptItem = { label: string; work: string; answer: string; box: Box; kind: "type" | "choose" | "select" | "none"; point: { x: number; y: number } | null; screen: { x: number; y: number } | null; later: boolean; printed?: boolean } & Partial<Place>;

/** Remember this look, and give its questions their places: always when showing answers, and until the page turns out to
 *  have somewhere to type (a page being filled in pays for its first look with questions only). */
function placeItems(run: PlaceRun, gray: Gray, pt: number, mask: Box, { placed, reply: { items } }: ReturnType<typeof sweepItems>, show: boolean) {
  const t0 = Date.now();
  const first = !run.found;
  run.found ||= items.length > 0;
  run.typed ||= items.some((it) => it.kind !== "none");
  if (!show && run.typed && !first) return places.keep(gray, placed, pt, mask);
  places.look(gray, placed, pt, mask).forEach((at, i) => Object.assign(items[i], at));
  bb("sweep", "sweep_place", { known: placed.length - places.fresh, fresh: places.fresh, ms: Date.now() - t0 });
}

ipcMain.handle("milo:sweep-plan", async (_e, skip: string[], extra?: string, name?: string, opts?: { run?: string; show?: boolean; /** the whole homework at once: from its file, from these screens, or (true) keep sharp pictures from now on */ whole?: "file" | number[] | true }) => {
  const theirs = await theirTestNow(askWords(extra));
  if (theirs) return { ...theirs, ask: true as const };
  if (placeTimer) clearTimeout(placeTimer); // (a slow answer must not cost him his memory)
  if (opts?.run && placeRun?.id !== opts.run) forgetPlaces(), (placeRun = { id: opts.run, found: false, typed: false, over: new AbortController(), win: null });
  const run = opts?.run ? placeRun : null;
  if (run) places.start(run.id);
  if (run && opts?.whole) run.pics ??= new Map();
  try {
    if (run && opts?.whole === "file") return await wholeHomework(run, await homeworkSource(), askWords(extra));
    if (run && Array.isArray(opts?.whole)) return await wholeHomework(run, await screenPages(run, opts.whole), askWords(extra));
    return await sweepLook(run, !!run && !!opts?.show, skip, extra, name);
  } finally {
    keepPlaces();
  }
});
type NoRoom = { ok: false; text: string; ask?: true; /** this many would start */ fits?: number };
/** The run becomes a big job, once it is known how much there is to do: room for it is asked for once. Undefined: he goes on. (What he only
 *  lists or looks at first, to know that, is a small call: if the answers fail, the list is kept and never paid for twice.) */
function roomFor(run: PlaceRun | null, kind: "homework" | "fill", size?: number, pages?: number): Promise<NoRoom | undefined> {
  if (!run || run.job) return Promise.resolve(undefined);
  return (run.asking ??= askRoom(run, kind, size, pages).finally(() => (run.asking = undefined)));
}
async function askRoom(run: PlaceRun, kind: "homework" | "fill", size?: number, pages?: number): Promise<NoRoom | undefined> {
  const o = await openJob(kind, size, pages);
  if (!o.ok) return { ok: false, ask: true, text: refusedText(kind, o.refused), ...(o.refused.fits ? { fits: o.refused.fits } : {}) };
  if (run !== placeRun || run.job) return void o.job.end("stopped"), run === placeRun ? undefined : { ok: false, text: "Stopped." };
  run.job = o.job;
}
/** What the first look at a page showed. `n`: questions, `more`: there is more of it, further down or on the next page. */
type Seen = { labels: string[]; more: boolean; said: string };
/** Doing a page screen by screen: is it a big job from here on, and is there room? What the first look shows is a small thing, and so is a page
 *  with nothing more on it, or when all he asked for is on the screen already ("the first 3 problems"). No room: what is read already is paid
 *  for and goes in all the same, and these are the words for the rest. Asked for once: after a no this run goes no further. */
async function roomToGoOn(run: PlaceRun | null): Promise<string | undefined> {
  const s = run?.seen;
  if (run?.short) return run.short;
  if (!run || run.job || !s?.labels.length || !s.more) return;
  const ns = [...new Set(s.labels.map(labelNum).filter((n) => !Number.isNaN(n)))], seen = ns.length || s.labels.length;
  // ("do problem 37", and nothing else: one of them. "Do problem 2 and then everything after it" is not)
  const one = s.said.match(/^\W*(?:(?:please|milo|hey|ok(?:ay)?|can you|could you|just|only|now)\W+)*(?:do|answer|solve|finish|complete|fill in)\s+(?:only\s+|just\s+)?(?:question|problem|number)\s+(\d{1,3})\W*(?:please|for me|milo)?\W*$/i)?.[1], range = wantedRange(s.said) ?? (one ? { from: Number(one), to: Number(one) } : null);
  if (range && (ns.length ? Math.max(...ns) >= range.to : seen >= range.to)) return;
  // ("fill": each screen goes to the AI once, in a call of its own. He named a part: then it is known how many problems, and about how many screens.
  // Else nobody knows, and the server takes the usual)
  const size = range ? range.to - range.from + 1 : seen > 15 ? seen : undefined, no = await roomFor(run, "fill", size, range ? Math.ceil(size! / seen) : undefined);
  return no && (run.short = no.text === "Stopped." ? undefined : forTheRest(no.text));
}
/** Its AI calls count in its job. */
const inRun = <T>(run: PlaceRun | null, f: () => T): T => (run?.job ? run.job.in(f) : f());
const askWords = (extra?: string) => String(extra ?? "").slice(0, 400), askName = (name?: string) => String(name ?? "").slice(0, 40);
async function sweepLook(run: PlaceRun | null, show: boolean, skip: string[], extra?: string, name?: string) {
  // the first look of a run: its questions choose the window (the windows are asked for while the picture is taken)
  const choosing = !!run && !run.win && !pickedArea, front = workWindow; // (he may click elsewhere while the AI reads)
  let list = null as Win[] | null;
  const asked = choosing ? listWindows().then((l) => void (list = l)) : null;
  const cap = await captureScreen();
  if (!cap.ok) return cap;
  if (asked) await Promise.race([asked, sleep(LIST_WAIT)]);
  const { shot } = cap;
  const mask = mouseMask(shot);
  const whole = choosing && seesTwo(list, front?.box ?? null, shot.bounds); // (nothing dimmed)
  const fj = whole ? { ask: false as const, small: toJpeg(shot.full, 1568), how: "screen", box: null } : await focusedJpeg(shot, 1568, "", false, run);
  const small = fj.small;
  // a picked area: only the questions in it (Nov 30: it answered the whole page around the area)
  const area = !fj.ask && fj.how === "picked" ? fj.box : null;
  if (run && run !== placeRun) return { ok: false as const, text: "Stopped." }; // (Stop came while the picture was taken)
  const r = await inRun(run, () => sweepPlan(small.b64, small.size, skip ?? [], askWords(extra), askName(name), { area: !!area, show, signal: run?.over.signal }));
  if (!r.ok) return r;
  if (area) r.data.questions = (r.data.questions ?? []).filter((q) => q?.box && inArea(q.box, area));
  if (run?.win) r.data.questions = inWindow(r.data.questions ?? [], runBox(run), shot, small.k);
  if (choosing) r.data.questions = chooseFor(run, r.data.questions ?? [], shot, small.k, list, front); // (a late list counts as well)
  const seen = sweepItems(r.data, shot, small.k, show);
  if (!run || run !== placeRun) return seen.reply; // (not after a Stop)
  if (seen.reply.items.length) run.got = true;
  // (what he sees on the first screen with questions says how much there is. One he only shows goes on to list the whole homework, and that
  // knows better; an area or page by page asks in milo:sweep-read)
  // (an area he picked is all there is)
  if (!run.seen?.more && seen.reply.items.length) run.seen = { labels: seen.reply.items.map((it) => it.label), more: !area && (seen.reply.more || !!seen.reply.next), said: askWords(extra) };
  // (nowhere to type: the answers are shown, see sweepCore)
  if (!show && (run.typed || seen.reply.items.filter((it) => it.kind === "none").length < Math.ceil(seen.reply.items.length * 0.7))) {
    await roomToGoOn(run);
    if (run !== placeRun) return { ok: false as const, text: "Stopped." };
  }
  const gray = onlyWindow(placeGray(shot.full), shot, run);
  placeItems(run, gray, shot.pxPerPt, mask, seen, show);
  const look = looks.begin({ shot, gray, scale: shot.pxPerPt, mask });
  if (seen.reply.next) run.pics = undefined; // (one question on each page: he reads page by page, as before)
  run.pics?.set(look, Promise.resolve({ jpeg: sharp(shot, run) }));
  return { ...seen.reply, look, window: windowNow(run), ...(run.short ? { short: run.short } : {}) };
}

// ---- The whole homework at once (Dec 24): its file when the tab shows one, else every screen, top to bottom -----------
/** `list` = the questions he does; `data` = what is in the data files that some of them need. */
type Homework = { pages: Page[]; list: Question[]; groups: Question[][]; data: Promise<(some: Question[]) => string>; /** groups that are with the AI */ busy: number; /** groups nobody has answered yet, and how many questions have an answer */ left: Set<number>; solved: number; /** for "now do the rest", once he has given answers */ asked: NonNullable<typeof lastPick> };
type Source = { how: string; pages: Page[]; /** pages of a PDF, screens and pictures: what goes along whole with every call */ n: number; class: { origin: string; course: number } | null; /** which homework it is, for "now do the rest" */ of: string };
let lastPick: { of: string; said: string; labels: string[]; at: number } | null = null; // (only names and his words, in memory)
const EDGE = 2576, TILES = 4784; // the sharpest picture the AI takes: pixels on the long side, tiles of 28 x 28
/** The homework's window alone, as sharp as the AI can see it. (The whole screen made small left it half blind.) */
function sharp(shot: Shot, run: PlaceRun | null): string {
  const all = shot.full.getSize(), { workArea, bounds, pxPerPt } = shot, b = areaPixels(runBox(run) ?? windowBox(run) ?? workArea, bounds, pxPerPt);
  const x = Math.max(0, Math.round(b.x)), y = Math.max(0, Math.round(b.y)), width = Math.min(all.width - x, Math.round(b.width)), height = Math.min(all.height - y, Math.round(b.height));
  const img = width > 40 && height > 40 && (width < all.width || height < all.height) ? shot.full.crop({ x, y, width, height }) : shot.full, s = img.getSize();
  const k = Math.min(1, EDGE / Math.max(s.width, s.height), Math.sqrt((TILES * 784) / (s.width * s.height)) * 0.985);
  return (k < 1 ? img.resize({ width: Math.round(s.width * k), height: Math.round(s.height * k), quality: "best" }) : img).toJPEG(82).toString("base64");
}
/** What the browser window on the screen shows, when the student works in it or only talks beside it. (He works in another
 *  app: then the homework is there, whatever an old tab behind it shows.) */
async function homeworkTab(): Promise<string> {
  const front = workWindow?.app ?? "", list = await listWindows();
  if (isPaused() || smokeOn() || (front && !isBrowser(front) && !isChat(front))) return "";
  const shown = list && visibleWindows(list, screen.getPrimaryDisplay().bounds).find(({ win, share }) => isBrowser(win.app) && share > 0.08)?.win.app;
  const app = isBrowser(front) ? front : shown;
  return app ? (await activeTab(app).catch(() => ({ url: "" }))).url : "";
}
const courseOf = (url: string) => {
  const t = topicOf(url), u = t ? null : /^https:\/\/[^/]+\.(?:brightspace|d2l|desire2learn)\.com\//i.test(url) ? new URL(url) : null, ou = Number(u && (u.searchParams.get("ou") ?? u.pathname.match(/^\/d2l\/(?:le\/(?:lessons|content)|home)\/(\d+)/i)?.[1]));
  return t ? { origin: t.origin, course: t.course } : u && ou ? { origin: u.origin, course: ou } : null;
};
const FILE_MOST = 12e6, PDF_PAGES = 20; // (a whole textbook is no homework: there he starts where the student is)
/** The file the open tab shows, as pages for the AI. null = there is none that can be read completely. */
async function homeworkSource(): Promise<Source | null> {
  const url = await homeworkTab(), topic = topicOf(url), where = courseOf(url);
  const get = (at: string) => fileBase64(where!.origin, at, FILE_MOST).catch(() => null);
  let b64: string | null = null;
  if (topic) b64 = await get(`${topic.origin}/d2l/api/le/${D2L_LE}/${topic.course}/content/topics/${topic.topic}/file`);
  else if (/^https:[^?#]+\.pdf(?:[?#]|$)/i.test(url)) b64 = where ? await get(url) : await publicPdf(url);
  if (!b64) return null;
  const buf = Buffer.from(b64, "base64"), kind = fileKind(buf);
  if (kind === "pdf") {
    const n = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false }).then((d) => d.getPageCount(), () => 0);
    return n && n <= PDF_PAGES ? { how: "pdf", n, pages: [{ pdf: b64 }], class: where, of: url } : null;
  }
  const parts = kind === "docx" ? docxParts(buf) : null, pages = parts && picturesFor(parts);
  return pages && { how: "word", n: pages.filter((p) => "b64" in p).length, pages, class: where, of: url };
}
async function publicPdf(url: string): Promise<string | null> {
  const r = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null), buf = r?.ok ? Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0))) : null;
  return buf && buf.length <= FILE_MOST && buf.subarray(0, 5).toString("latin1") === "%PDF-" ? buf.toString("base64") : null;
}
/** The pictures of a Word file, cut as Word shows them. null = one of them cannot be opened. */
function picturesFor(parts: Part[]): Page[] | null {
  const many = parts.filter((p) => "picture" in p).length > 20, out: Page[] = [];
  for (const p of parts) {
    if ("text" in p) {
      out.push(p);
      continue;
    }
    const img = nativeImage.createFromBuffer(p.picture), { width, height } = img.getSize();
    if (img.isEmpty()) {
      if (p.crop || p.type !== "image/gif") return null;
      out.push({ b64: p.picture.toString("base64"), type: p.type });
      continue;
    }
    const c = p.crop, cut = c ? img.crop({ x: Math.round(c.left * width), y: Math.round(c.top * height), width: Math.max(1, Math.round((1 - c.left - c.right) * width)), height: Math.max(1, Math.round((1 - c.top - c.bottom) * height)) }) : img;
    const s = cut.getSize(), k = Math.min(1, (many ? 1900 : EDGE) / Math.max(s.width, s.height));
    if (!c && k === 1 && p.picture.length < 3e6) out.push({ b64: p.picture.toString("base64"), type: p.type });
    else out.push({ b64: (k < 1 ? cut.resize({ width: Math.round(s.width * k), height: Math.round(s.height * k), quality: "best" }) : cut).toJPEG(88).toString("base64"), type: "image/jpeg" });
  }
  return out;
}
/** The problem he names ("a study guide based on problem 16"), from the homework file that is open: what it asks, no answers. */
async function homeworkProblem(said: string) {
  const from = await homeworkSource(), at = from && topicOf(from.of);
  if (!from || !at) return null;
  const r = await listOnce(from.pages);
  if (!r.ok) return { ask: r.text };
  const p = r.data.length ? await pick(r.data, said) : null;
  if (!p) return null;
  if (!p.ok) return { ask: p.text };
  if (!p.data.ids.length) return { ask: p.data.ask };
  const some = r.data.filter((q) => p.data.ids.includes(q.id)), about = await d2lOptional<{ Title?: string; Url?: string }>(at.origin, `/d2l/api/le/${D2L_LE}/${at.course}/content/topics/${at.topic}`).catch(() => null);
  bb("homework", "guide", { of: r.data.length, names: some.map((q) => q.label).join(", ").slice(0, 200) });
  return { course: at.course, name: toldAs(r.data, p.data.ids) || "your homework", asks: some.map((q) => `${q.label}: ${q.asks}`), title: `${about?.Title ?? ""} ${(about?.Url ?? "").split("/").pop()!.replace(/%20|_/g, " ")}` };
}
/** The screens he went through, top to bottom. */
async function screenPages(run: PlaceRun, order: number[]): Promise<Source | null> {
  const got = await Promise.all(order.slice(0, 60).map((n) => run.pics?.get(Number(n)) ?? null)), many = got.length > 20, url = await homeworkTab();
  const pages = got.flatMap((p): Page[] => {
    if (!p) return [];
    const img = many ? nativeImage.createFromBuffer(Buffer.from(p.jpeg, "base64")) : null, s = img?.getSize(), k = s ? Math.min(1, 1900 / Math.max(s.width, s.height)) : 1;
    return [{ b64: k < 1 ? img!.resize({ width: Math.round(s!.width * k), height: Math.round(s!.height * k), quality: "best" }).toJPEG(80).toString("base64") : p.jpeg, type: "image/jpeg" }];
  });
  return pages.length ? { how: "screens", n: pages.length, pages, class: courseOf(url), of: url } : null;
}
/** The list of the questions of it. `none`: there is no such homework, he goes on another way. */
async function wholeHomework(run: PlaceRun, from: Source | null, said: string) {
  const t0 = Date.now(), none = { ok: false as const, none: true, text: "" };
  if (run !== placeRun) return { ok: false as const, text: "Stopped." };
  bb("homework", "source", { how: from?.how ?? "none", texts: from?.pages.filter((p) => "text" in p).length ?? 0, pictures: from?.pages.filter((p) => "b64" in p).length ?? 0 });
  if (!from) return none;
  const r = await listOnce(from.pages, said, undefined, run.over.signal);
  if (run !== placeRun) return { ok: false as const, text: "Stopped." };
  if (!r.ok) return { ok: false as const, text: r.text };
  bb("homework", "list", { n: r.data.length, again: !!r.again, names: r.data.map((q) => q.label).join(", ").slice(0, 380), ms: Date.now() - t0 });
  if (!r.data.length) return none;
  // only the ones he asked for ("only problem 16", "16 but just part b", "skip the last one")
  const same = lastPick && from.of && lastPick.of === from.of && Date.now() - lastPick.at < 15 * 60_000 ? lastPick : null;
  const p = await pick(r.data, said, same, undefined, run.over.signal);
  if (run !== placeRun) return { ok: false as const, text: "Stopped." };
  if (!p.ok) return { ok: false as const, ask: true, text: p.text };
  const list = r.data.filter((q) => p.data.ids.includes(q.id)), left = r.data.length - list.length;
  bb("homework", "pick", { wanted: list.length, of: r.data.length, names: list.map((q) => q.label).join(", ").slice(0, 380) });
  if (!list.length) return { ok: false as const, ask: true, text: p.data.ask };
  // (a page he had begun to fill in, and nothing can be typed there: that was another job)
  void run.job?.end("done");
  run.job = undefined;
  const no = await roomFor(run, "homework", list.length, from.n);
  if (no) {
    const n = no.fits ? wholeOf(list, no.fits) : 0;
    return { ...no, text: no.fits ? sayWhole(no.text, n) : no.text, fits: n || undefined, rest: forTheRest(no.text) };
  }
  run.pics?.clear();
  run.got = undefined; // (from here on only its own answers count: hw.solved)
  run.hw = { busy: 0, left: new Set(groups(list).map((_, i) => i)), solved: 0, asked: { of: from.of, said, labels: list.map((q) => q.label), at: Date.now() }, pages: from.pages, list, groups: groups(list), data: classData(from.class, list, r.data, from.pages) };
  return { ok: true as const, items: [], more: false, whole: { ok: true as const, lines: list.map(({ id, label }) => ({ id, label })), groups: run.hw.groups.map((g) => g.map((q) => q.id)), ...(from.n >= MANY_PAGES && !isWarm(from.pages) ? { cold: true as const } : {}), ...(left ? { some: { left, told: toldAs(r.data, p.data.ids) } } : {}) } };
}
/** The data files the problems need, from the same class, counted by code: for each group of questions its own. */
async function classData(where: Source["class"], list: Question[], every: Question[], pages: Page[]): Promise<(some: Question[]) => string> {
  const all = where && list.length ? await contentTopics(where.origin, { id: where.course } as Parameters<typeof contentTopics>[1]).catch(() => []) : [];
  const text = pages.map((p) => ("text" in p ? p.text : "")).join("\n"), told = new Map<string, string>(), need = (some: Question[]) => sheetsFor(some, every, text, all);
  const { found, gone } = need(list);
  await Promise.all(found.slice(0, 20).map(async (f) => {
    const b64 = await fileBase64(where!.origin, new URL(f.Url, where!.origin).href, FILE_MOST).catch(() => null), is = b64 && dataSummary(f.Title, Buffer.from(b64, "base64"));
    if (is) told.set(f.Url, is);
  }));
  if (found.length || gone.length) bb("homework", "data", { asked: found.length + gone.length, found: told.size });
  return (some) => {
    const n = need(some);
    return [...n.found.map((f) => told.get(f.Url) ?? `DATA FILE ${f.Title}: it is in the class, but it could not be read.`), ...n.gone.map((x) => `DATA FILE ${x}: it is not in the class, so nobody can open it.`)].join("\n\n");
  };
}
async function homeworkAnswers(run: PlaceRun, hw: Homework, group: number, said: string) {
  const some = hw.groups[group], t0 = Date.now();
  if (!some) return { ok: false as const, text: "Stopped." };
  const r = await inRun(run, async () => answerThem(hw.pages, some, (await hw.data)(some), said, { signal: run.over.signal }));
  if (run !== placeRun) return { ok: false as const, text: "Stopped." };
  hw.left.delete(group);
  if (r.ok) hw.solved += r.data.filter((a) => a.answer !== null).length;
  // the last ones are in. Not one answer in all of it: it failed, and he says so if it was given back
  const back = hw.left.size ? "" : ((await run.job?.end(hw.solved ? "done" : "failed")) ?? "");
  if (r.ok) lastPick = hw.asked;
  bb("homework", "answers", { group, asked: some.length, ok: r.ok, ...(r.ok ? { answered: r.data.filter((a) => a.answer !== null).length, no_file: r.data.filter((a) => a.file).length } : {}), ms: Date.now() - t0 });
  return r.ok ? { ok: true as const, answers: r.data, ...(back ? { back } : {}) } : { ok: false as const, text: andSay(r.text, back) };
}
/** The window that counts: the one of this homework run, else the one he is working in. null = look at the whole screen. */
function windowBox(run: PlaceRun | null): ScreenRect | null {
  const box = run?.win?.box ?? workWindow?.box;
  return box && worthFocusing(box, screen.getPrimaryDisplay().bounds) ? box : null;
}
/** The same, over the screen: answer tags stay inside it. */
function windowNow(run: PlaceRun): Box | undefined {
  const box = windowBox(run);
  return box ? screenToOverlay(box) : undefined;
}

// ---- The window of a homework run (runWindow.ts): the questions choose it, once, and the whole run stays in it ----
const LIST_WAIT = 500; // ms he waits for the list of windows at most (it may hang)
const listWindows = async () => (isPaused() || smokeOn() ? null : windowsOnScreen());
const LOST = { ok: false as const, text: "I lost the homework window. Click it and ask me again." };

/** A box of the AI (its pixels) on the screen (points). `k` = the AI's pixels per point. */
const aiToScreen = (b: Box, bounds: ScreenRect, k: number): ScreenRect => ({ x: bounds.x + b.x / k, y: bounds.y + b.y / k, width: b.width / k, height: b.height / k });
/** The window this run stays in. null = a picked area, or nobody knows the windows: every question counts, as ever. */
const runBox = (run: PlaceRun | null) => (pickedArea || !run?.win || run.win.id === null ? null : run.win.box);
/** The later looks: another window is dimmed, but the AI may read it all the same. */
const inWindow = (all: SweepItem[], win: ScreenRect | null, { bounds, pxPerPt }: Pick<Shot, "bounds" | "pxPerPt">, shrunk: number) => (win ? all.filter((q) => q?.box && inRegion(aiToScreen(q.box, bounds, shrunk * pxPerPt), win)) : all);

/** The first look was read: choose the window. Returns the questions without those in other windows. `shrunk` = the AI's pixels
 *  per pixel of the picture, `front` = the window he worked in when the picture was taken: it stays, unless the questions are
 *  in another one. The list only corrects. */
function chooseFor(run: PlaceRun, all: SweepItem[], { bounds, pxPerPt }: Shot, shrunk: number, list: Win[] | null, front: typeof workWindow): SweepItem[] {
  const k = shrunk * pxPerPt, boxes = all.filter((q) => q?.box && q.answer).map((q) => aiToScreen(q.box, bounds, k));
  const elsewhere = !!front && boxes.filter((b) => !inRegion(b, front.box)).length > boxes.length / 2;
  const two = !!list && seesTwo(list, front?.box ?? null, bounds), chosen = two ? chooseWindow(boxes, list, front?.app ?? "") : null;
  // his window in the list
  const near = (a: ScreenRect, b: ScreenRect) => (["x", "y", "width", "height"] as const).every((side) => Math.abs(a[side] - b[side]) <= 4);
  const his = front && list?.find((w) => w.app === front.app && near(w.box, front.box));
  // (his window is not in the list as he knows it, but the questions are in it: it stays)
  const other = chosen && chosen !== his && (his || elsewhere || chosen.app !== front?.app) ? chosen : null;
  bb("sweep", "window", { windows: list?.length ?? null, window: other ? "questions" : his ? "front" : "unknown" });
  const win = other ?? his;
  // (he sees this window and works in it: what lies on it now is see-through, or leaves enough of it)
  const under = win && list ? list.slice(0, list.indexOf(win)).filter((w) => cut(w.box, win.box)).map((w) => w.id) : [];
  if (list && win) run.win = { id: win.id, box: (other && cut(other.box, bounds)) ?? front?.box ?? bounds, listed: win.box, under, list, ask: two };
  else if (!list && elsewhere) {
    const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
    const over = { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
    run.win = { id: null, box: bounds, list: [], ask: false, at: middle(over) };
  } else run.win = { id: null, box: front?.box ?? bounds, list: [], ask: false };
  return list && chosen ? all.filter((q) => q?.box && questionOwner(middle(aiToScreen(q.box, bounds, k)), list) === chosen) : all;
}

/** Ask for the windows again, never twice at a time. It lands in this run's own window: a late one changes no other run. */
const askList = (win: RunWindow) => (win.asking ??= listWindows().then((list) => ((win.list = list ?? win.list), void (win.asking = null))));
/** What scrolls, and where the pointer goes. In a run: in its window and nowhere else. null = that one is gone, or covered. */
function scrollSpotFor(run: PlaceRun | null, frame?: ScreenRect): { area: ScreenRect; at: Point } | null {
  const win = pickedArea ? null : run?.win, { bounds, workArea } = screen.getPrimaryDisplay();
  if (!win || win.id === null) {
    const area = scrollArea(run, frame);
    return { area, at: win?.at && inRegion({ ...win.at, width: 0, height: 0 }, area) ? win.at : middle(area) };
  }
  const now = win.list.find((w) => w.id === win.id)?.box, on = now && cut(now, bounds);
  if (!on) return null;
  if (!isDeepStrictEqual(now, win.listed)) (win.box = on), (win.listed = now); // (it moved)
  // beside everything that lies on it, if there is such a place; else only what came later covers it
  const spot = (list: Win[]) => scrollSpot(windowBox(run) ?? workArea, list, win.id!, frame), old = (w: Win) => !!win.under?.includes(w.id);
  const over = (w: Win) => isDeepStrictEqual(cut(w.box, on), on); // (all of it)
  return spot(win.list) ?? spot(win.list.filter((w) => !(old(w) && over(w)))) ?? spot(win.list.filter((w) => !old(w)));
}
/** Scroll there. The windows are asked for in the background, for the next time (only the first scroll beside another window
 *  waits for them). It moved nothing: is the window still where it was? If not, once more where it is now. */
async function scrollIn<R>(frame: ScreenRect | undefined, scroll: (area: ScreenRect, at: Point) => Promise<R>, still: (r: R) => boolean): Promise<R | { ok: false; text: string }> {
  const run = placeRun, win = run?.win && run.win.id !== null && !pickedArea ? run.win : null;
  const asked = win && askList(win);
  if (win?.ask) {
    win.ask = false;
    await Promise.race([asked, sleep(LIST_WAIT)]);
    if (run !== placeRun) return { ok: false, text: "Stopped." }; // (an old run never scrolls in a new one)
  }
  const spot = scrollSpotFor(run, frame);
  if (!spot) return LOST;
  const r = await scroll(spot.area, spot.at);
  if (!win || run !== placeRun || !still(r)) return r;
  const now = scrollSpotFor(run, frame);
  if (!now) return LOST;
  return isDeepStrictEqual(now, spot) ? r : scroll(now.area, now.at);
}
/** For the memory of places: everything outside the run's window is blank, so nothing that goes on there makes a question new.
 *  (White, like paper: samePlace.ts takes the most common gray for the paper.) */
function onlyWindow(gray: Gray, { bounds, pxPerPt }: Shot, run: PlaceRun | null): Gray {
  if (!run?.win) return gray;
  const b = areaPixels(run.win.box, bounds, pxPerPt), { w, h } = gray, d = new Uint8Array(w * h).fill(255);
  const x0 = Math.max(0, Math.round(b.x)), x1 = Math.min(w, Math.round(b.x + b.width));
  for (let y = Math.max(0, Math.round(b.y)); y < Math.min(h, Math.round(b.y + b.height)); y++) d.set(gray.d.subarray(y * w + x0, y * w + x1), y * w + x0);
  return { w, h, d };
}

// ---- Showing answers: he scrolls and takes pictures while the AI reads them, several at once (readThrough.ts) ----
type SweptReply = ReturnType<typeof sweepItems>["reply"];
/** Is his own bar (top center, nearly black) in a quiet picture, where the first one, taken with him faded out, had none?
 *  Then this Mac does not keep him out of the pictures, and he has to fade for each of them, as before. */
function barShows(first: Shot, now: Picture<Shot>): boolean {
  const { bounds, workArea } = now.shot, pt = now.scale;
  const x0 = Math.round((workArea.x - bounds.x + workArea.width / 2 - 150) * pt), y0 = Math.round((workArea.y - bounds.y + 18) * pt);
  const was = placeGray(first.full.crop({ x: x0, y: y0, width: Math.round(300 * pt), height: Math.round(36 * pt) })); // (the whole picture: his bar is not inside every window)
  let dark = 0, came = 0, n = 0;
  for (let y = y0; y < y0 + 36 * pt; y += 3) for (let x = x0; x < x0 + 300 * pt; x += 3, n++) if (now.gray.d[y * now.gray.w + x] < 45) dark++, (came += was.d[(y - y0) * was.w + x - x0] > 70 ? 1 : 0);
  return dark > 0.6 * n && came > 0.5 * n;
}
let fades: string | null = null; // the run in which he has to fade
async function lookAtPage() {
  const run = placeRun, id = run?.id ?? "", first = looks.untouched;
  let got = await lookNow(fades !== id);
  if (got.ok && first && fades !== id && barShows(first.shot, got.pic)) {
    fades = id;
    bb("sweep", "shows_in_pictures", {});
    got = await lookNow(false);
  }
  return got.ok ? { ok: true as const, pic: { ...got.pic, gray: onlyWindow(got.pic.gray, got.pic.shot, run) } } : got;
}
const looks = new SweepLooks<Shot, { jpeg: string; size: { width: number; height: number }; k: number; shot: Omit<Shot, "full">; win: ScreenRect | null }, SweptReply>({
  places,
  look: lookAtPage,
  wait: sleep,
  scroll: (dy) => wheel(stepAt, dy),
  click: async (at) => {
    // ("Next" on the last page can be the button that hands it in)
    const held = await clickHeld(at, [], pressDeps);
    if (held) throw new Error(held.why === "turn_in" ? TURN_IN_LINE : TRY_LINE(held.words));
    await click(at.x, at.y);
  },
  bubbles: (scale) => {
    const list = placeRun?.win?.list ?? [], mine = list.find((w) => w.id === placeRun?.win?.id);
    return mine ? list.slice(0, list.indexOf(mine)).filter((w) => isBubble(w, mine)).map((w) => areaPixels(w.box, screen.getPrimaryDisplay().bounds, scale)) : [];
  },
  shrink: async (shot) => {
    const win = runBox(placeRun); // (as it is in this picture)
    if (placeRun?.pics) return { jpeg: sharp(shot, placeRun), size: { width: 0, height: 0 }, k: 1, shot: { pxPerPt: shot.pxPerPt, bounds: shot.bounds, workArea: shot.workArea }, win };
    const { small } = await focusedJpeg(shot, 1568, "", false, placeRun);
    return { jpeg: small.b64, size: small.size, k: small.k, shot: { pxPerPt: shot.pxPerPt, bounds: shot.bounds, workArea: shot.workArea }, win };
  },
  ask: async (sent, extra, name, signal) => {
    const r = await sweepPlan(sent.jpeg, sent.size, [], askWords(extra), askName(name), { area: false, show: true, signal });
    if (!r.ok) return { ok: false, text: r.text, busy: /overloaded|a lot of requests|hiccup|couldn't reach/i.test(r.text), limit: outOfAI(r.text) };
    r.data.questions = inWindow(r.data.questions ?? [], sent.win, sent.shot, sent.k);
    const { placed, reply } = sweepItems(r.data, sent.shot as Shot, sent.k, true);
    return { ok: true, placed, reply, put: (at) => at.forEach((p, i) => Object.assign(reply.items[i], p)) };
  },
  log: (known, fresh, ms) => bb("sweep", "sweep_place", { known, fresh, ms }),
});
let stepAt: Point = { x: 0, y: 0 }; // the pointer, during a step
ipcMain.handle("milo:sweep-step", async (_e, to: "up" | "down" | "back" | "next", at?: { x: number; y: number }, frame?: ScreenRect) => {
  const t0 = Date.now();
  keepPlaces();
  const step = (area: ScreenRect, spot: Point) => {
    const { bounds } = screen.getPrimaryDisplay();
    stepAt = spot;
    return looks.step(to, at, { box: area, pixels: (p) => areaPixels(area, bounds, p.scale) });
  };
  const run = placeRun, r = await withHands(() => scrollIn(frame, step, (did) => did.ok && did.ended && to !== "next"));
  if (run?.pics && run === placeRun && r.ok && r.look > 0 && to !== "back") run.pics.set(r.look, looks.take(r.look));
  bb("sweep", "step", r.ok ? { to, look: r.look, ended: r.ended, by: Math.round(r.travelled), nothing_new: r.nothingNew, ...(r.home === undefined ? {} : { home: r.home }), ms: Date.now() - t0 } : { to, ok: false, ms: Date.now() - t0 });
  return r;
});
ipcMain.handle("milo:sweep-read", async (_e, look: number, extra?: string, name?: string) => {
  const t0 = Date.now(), hw = placeRun?.hw;
  keepPlaces();
  if (placeRun && hw) {
    // (`look` = the group of questions. Nothing is forgotten while the AI works on one of them)
    hw.busy++;
    if (placeTimer) clearTimeout(placeTimer);
    return homeworkAnswers(placeRun, hw, Number(look), askWords(extra)).finally(() => --hw.busy || placeRun?.hw !== hw || keepPlaces());
  }
  const run = placeRun, no = await roomToGoOn(run);
  if (no) return { ok: false as const, limit: true, text: no };
  if (run !== placeRun) return { ok: false as const, text: "Stopped." }; // (Stop came while room was asked for)
  const r = await inRun(run, () => looks.read(look, askWords(extra), askName(name))).catch((err: Error) => ({ ok: false as const, text: err.message }));
  keepPlaces();
  if (run && r.ok && r.items.length) run.got = true;
  bb("sweep", "read", { look, ok: r.ok, ...(r.ok ? { items: r.items.length } : {}), ms: Date.now() - t0 });
  return r;
});
/** This look is not needed. No number: the run is over, and so is everything kept for it (`how` it went). */
ipcMain.on("milo:sweep-drop", (_e, look?: number, how?: unknown) => (typeof look === "number" ? (placeRun?.pics?.delete(look), looks.drop(look)) : forgetPlaces(how === "done" || how === "failed" ? how : "stopped")));

ipcMain.handle(
  "milo:sweep-fill",
  async (_e, item: { kind: string; screen: { x: number; y: number } | null; answer: string }, opts?: { next?: boolean }) => {
    if (!item.screen) return { ok: true };
    if (await theirTestNow()) return { ok: false }; // (a page that turned into a test since he read it)
    keepPlaces(); // (a long page takes longer than 2 minutes to fill in: that is no quiet)
    if (opts?.next) places.moved({ kind: "next" });
    handsBusy++;
    overlay?.setFocusable(false);
    overlay?.blur();
    applyClickable();
    try {
      await sleep(60);
      if ((await clickHeld(item.screen, [], pressDeps))?.why === "turn_in") return bb("sweep", "graded_press_held", {}), { ok: false, text: TURN_IN_LINE };
      await click(item.screen.x, item.screen.y);
      await sleep(item.kind === "type" ? 150 : item.kind === "select" ? 350 : 220); // let a radio/checkbox register before moving on
      if (item.kind === "select") {
        // a real menu jumps to what you type and Return picks it; a custom-drawn list ignores that and stays
        // open, so then find the option on screen and click it
        await typeText(item.answer.replace(/[\r\n]+/g, " "));
        await sleep(150);
        // Return picks it, but in a form it can also hand the homework in: only when the keyboard is surely on a list. Else the
        // option is found on the screen and clicked, below
        const on = await pressDeps.page().then((p) => p && focusOf(p), () => null);
        if (on && (on.tag === "select" || /^(?:combobox|listbox|option)$/.test(on.role ?? ""))) await pressKeys("return");
        await sleep(250);
        const cap = await captureScreen();
        let at: { x: number; y: number } | null = null;
        if (cap.ok) {
          const small = toJpeg(cap.shot.full, 1568);
          const p = await findOption(small.b64, small.size, item.answer).catch(() => null);
          const k = small.k * cap.shot.pxPerPt;
          if (p) at = { x: cap.shot.bounds.x + p.x / k, y: cap.shot.bounds.y + p.y / k };
        }
        if (at) await click(at.x, at.y);
      }
      if (item.kind === "type") {
        await pressKeys("cmd+a"); // replace anything already in the box
        await typeText(item.answer, /[\r\n]/.test(item.answer)); // (a line break typed key by key is Enter)
        await sleep(80);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, text: (err as Error).message };
    } finally {
      if (placeRun && !placeRun.hw?.busy) keepPlaces();
      handsBusy = Math.max(0, handsBusy - 1);
      applyClickable();
      overlay?.setFocusable(true);
    }
  }
);

/** Back to the top of the page (for the final "did I miss anything?" pass). */
ipcMain.handle("milo:scroll-top", async () => {
  handsBusy++;
  overlay?.setFocusable(false);
  overlay?.blur();
  const top = async (_area: ScreenRect, at: Point) => {
    places.moved({ kind: "top" });
    // the wheel works even when a text box has focus (where ⌘↑ would just move the cursor)
    if (!(await scrollAt(at.x, at.y, -30000))) {
      await pressKeys("escape");
      await pressKeys("cmd+up");
    }
    await sleep(700);
    return { ok: true };
  };
  try {
    return await scrollIn(undefined, top, () => false);
  } catch (err) {
    return { ok: false, text: (err as Error).message };
  } finally {
    handsBusy = Math.max(0, handsBusy - 1);
    overlay?.setFocusable(true);
  }
});
/** The part of the screen he scrolls: the frame the AI saw, the picked area, the window that counts, or all of it. */
function scrollArea(run: PlaceRun | null, frame?: ScreenRect): ScreenRect {
  const ok = (b?: ScreenRect) => !!b && [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 40 && b.height > 40;
  return (ok(frame) ? frame : null) ?? pickedArea?.box ?? windowBox(run) ?? screen.getPrimaryDisplay().workArea;
}
/** Around the mouse pointer, in the picture's pixels: what is there does not count when two pictures are compared. */
function mouseMask(shot: Shot, mouse = screen.getCursorScreenPoint()) {
  const pt = shot.pxPerPt;
  return { x: (mouse.x - shot.bounds.x - 16) * pt, y: (mouse.y - shot.bounds.y - 16) * pt, width: 32 * pt, height: 32 * pt };
}
/** The page as it is now. Quiet: his card must not blink at every step (content protection keeps him out of the picture). */
async function lookNow(quiet = true): Promise<{ ok: true; pic: Picture<Shot> } | { ok: false; text: string }> {
  const cap = await captureScreen(quiet);
  return cap.ok ? { ok: true, pic: { shot: cap.shot, gray: placeGray(cap.shot.full), scale: cap.shot.pxPerPt, mask: mouseMask(cap.shot) } } : cap;
}
/** Milo's hands are on the page: his own window must not catch the click or the keys. */
async function withHands<R>(work: () => Promise<R>): Promise<R | { ok: false; text: string }> {
  handsBusy++;
  overlay?.setFocusable(false);
  overlay?.blur();
  applyClickable();
  try {
    return await work();
  } catch (err) {
    return { ok: false, text: (err as Error).message };
  } finally {
    handsBusy = Math.max(0, handsBusy - 1);
    applyClickable();
    overlay?.setFocusable(true);
  }
}
/** The wheel in the middle of the area (or beside what covers it), so that the right pane scrolls; an older helper only knows Page Up and Page Down. */
async function wheel(at: Point, dy: number): Promise<boolean> {
  if (await scrollAt(at.x, at.y, dy)) return true;
  await pressKeys("escape"); // (leave any text box, so that the page itself scrolls)
  await pressKeys(dy < 0 ? "pageup" : "pagedown");
  return false;
}
ipcMain.handle("milo:scroll-page", (_e, frame?: ScreenRect, up?: boolean, once?: boolean) => {
  const run = placeRun;
  const page = async (area: ScreenRect, at: Point) => {
    const before = await lookNow();
    if (!before.ok) return before;
    const { bounds } = screen.getPrimaryDisplay(), box = (p: { scale: number }) => areaPixels(area, bounds, p.scale);
    let native = true;
    const r = await moveOn(
      // tell the homework memory how the page moved: which way, how far (a Page Down: not known), and where in the picture
      { look: () => lookNow(), wait: sleep, scroll: async (dy) => (native = await wheel(at, dy)), told: (by) => places.moved({ kind: up ? "up" : "down", ...(by === undefined ? {} : { by }), area: box(before.pic) }), stopped: () => run !== placeRun },
      before.pic,
      area.height,
      box,
      { up: !!up, once: !!once }
    );
    if (!r.ok) return r;
    const moved = once ? r.moved : !r.ended;
    bb("sweep", "scroll", { native, moved, up: !!up });
    return { ok: true as const, moved };
  };
  return withHands(() => scrollIn(frame, page, (did) => did.ok && !did.moved));
});

// ---------- watch me work ------------------------------------------------------------------
const watchGate = new WatchGate();

/** Tiny grayscale fingerprint of the screen, to skip checks when nothing changed. */
function thumb(img: Electron.NativeImage) {
  return img.resize({ width: 64, height: 40, quality: "good" }).toBitmap();
}

ipcMain.handle("milo:watch-check", async (_e, force: boolean) => {
  const theirs = await theirTestNow("", true);
  if (theirs) return theirs;
  const cap = await captureScreen();
  if (!cap.ok) return cap;
  const { shot } = cap;
  const t = thumb(shot.full);
  if (!watchGate.look(t, force)) return { ok: true, changed: false };
  const small = force ? (await focusedJpeg(shot, 1568, "", false)).small : toJpeg(shot.full, 1568);
  const r = await watchCheck(small.b64, small.size, force);
  if (!r.ok) return r;
  const k = small.k * shot.pxPerPt;
  const b = r.data.box;
  const box =
    r.data.found_mistake && b
      ? {
          x: shot.bounds.x + b.x / k - shot.workArea.x,
          y: shot.bounds.y + b.y / k - shot.workArea.y,
          width: b.width / k,
          height: b.height / k,
        }
      : null;
  return { ok: true, changed: true, mistake: r.data.found_mistake && (r.data.confidence ?? 0) >= 0.75 && !!box, box, hint: r.data.hint };
});
ipcMain.on("milo:watch-reset", () => watchGate.reset());
/** "Milo, handle this": look at the screen and offer 2-3 things to do. */
ipcMain.handle("milo:suggest", async (_e, said: string) => {
  const theirs = await theirTestNow(String(said ?? ""));
  if (theirs) return theirs;
  const cap = await captureScreen();
  if (!cap.ok) return cap;
  const fj = await focusedJpeg(cap.shot, 1280, String(said ?? ""));
  if (fj.ask) return ASKED;
  const small = fj.small;
  const r = await suggestActions(small.b64, small.size, String(said ?? "").slice(0, 200));
  track("suggest", { ok: r.ok, n: r.ok ? r.data.options.length : 0, ...(r.ok ? {} : { err: r.text.slice(0, 80) }) });
  if (r.ok && !r.data.options.length) bb("suggest", "no_options", { seen: r.data.seen.slice(0, 80) });
  if (r.ok) screenSeen.note(r.data.seen); // "A D2L stats homework...": what "make flashcards on this" is about
  return r.ok ? { ok: true, seen: r.data.seen, options: r.data.options, homework: r.data.homework, problem: r.data.problem, parts: r.data.parts } : r;
});
/** "Milo, check this" (Preflight beta): the work on screen against the rubric they copied (if any). */
ipcMain.handle("milo:preflight", async () => {
  const theirs = await theirTestNow();
  if (theirs) return theirs;
  const clip = (await clipboard.readText()).trim();
  const rubric = looksLikeRubric(clip) ? clip : "";
  const cap = await captureScreen();
  if (!cap.ok) return cap;
  const fj = await focusedJpeg(cap.shot, 1568, "check my work");
  if (fj.ask) return ASKED;
  const small = fj.small;
  const r = await preflightCheck({ jpeg: small.b64, size: small.size, rubric: rubric || undefined });
  track("preflight", { ok: r.ok, rubric: !!rubric, n: r.ok ? r.data.items.length : 0, confirmed: r.ok ? r.data.items.filter((i) => i.status === "confirmed").length : 0 });
  return r.ok ? { ok: true, ...r.data, rubricFrom: rubric ? "clipboard" : null } : r;
});
// ---------- Optional: follow a class's syllabus AI rules (off unless the student turns it on) ----------
ipcMain.on("milo:context-set", (_e, c: Partial<StudentContext> & { /** what they said about the quiz in front (testWord.ts) */ testWord?: unknown }) => {
  if (c?.testWord === "ok" || c?.testWord === "no" || c?.testWord === "over") return takeWord(c.testWord);
  setStudentContext(c ?? {});
});
ipcMain.handle("milo:rules-get", () => loadRules());
ipcMain.handle("milo:rules-set", async (_e, q: { classId: string; course: string; on: boolean; portal: string; fromScreen?: boolean }) => {
  const id = String(q?.classId ?? "");
  const course = String(q?.course ?? "").slice(0, 120);
  if (!id) return { ok: false, text: "No class." };
  if (!q.on) {
    saveRule(id, null);
    track("rules_off", {});
    return { ok: true, rules: loadRules() };
  }
  let level: Level = "unclear";
  let quote = "";
  let source = "No syllabus found in D2L";
  let why = "";
  try {
    if (q.fromScreen) {
      // the syllabus the student has open: the Chrome page's text if we can get it, plus a screenshot (PDFs, Word)
      const front = await frontApp().catch(() => "");
      const page = bridgeConnected() && /Google Chrome/i.test(front) ? ((await ext("snapshot", {}, 8000).catch(() => null)) as { text?: string; title?: string } | null) : null;
      const cap = await captureScreen();
      source = page?.title ? `${page.title} (your screen)` : "The syllabus on your screen";
      const r = await readAiPolicy({ text: page?.text && page.text.length > 200 ? page.text : undefined, jpeg: cap.ok ? toJpeg(cap.shot.full, 1568).b64 : undefined });
      if (r.ok) ({ level, quote } = cleanPolicy(r.data));
      const rules = saveRule(id, { course, level, quote, readAt: Date.now(), source });
      track("rules_on", { level, found: !!quote, screen: true });
      return { ok: true, rules };
    }
    const list = q.portal ? await d2lCourses(String(q.portal)) : [];
    const c = d2lMatch(course, list);
    const src = c ? await syllabusSource(String(q.portal), c, { wantAi: true }) : null;
    why = !q.portal ? "no_portal" : !list.length ? "no_courses" : !c ? "no_course_match" : !src ? "no_syllabus" : "found";
    if (src && (src.text || src.pdf)) {
      source = src.title;
      const r = await readAiPolicy({ text: src.text || undefined, pdf: src.pdf });
      if (r.ok) ({ level, quote } = cleanPolicy(r.data));
    }
  } catch (e) {
    bb("rules", "read_failed", { error: (e as Error).message.slice(0, 120) });
  }
  const rules = saveRule(id, { course, level, quote, readAt: Date.now(), source });
  track("rules_on", { level, found: source !== "No syllabus found in D2L", why });
  return { ok: true, rules };
});
/** The student changes a class's level themselves (their call; the quote stays visible). */
ipcMain.handle("milo:rules-level", (_e, classId: string, level: Level) => {
  const r = loadRules()[String(classId)];
  if (!r || !["none", "study", "credit", "allowed", "unclear"].includes(level)) return loadRules();
  return saveRule(String(classId), { ...r, level, source: `${r.source} (you changed the level)` });
});
/** Before Milo fills in, writes or checks work: is the class on screen / named one that follows rules that say no? */
ipcMain.handle("milo:rules-check", async (_e, act: Act, said: string) => {
  try {
    const rules = loadRules();
    if (!Object.keys(rules).length) return { ok: true };
    const w = await frontWindow().catch(() => ({ title: "" }));
    const r = ruleFor(rules, String(said ?? ""), w.title || "");
    if (!r || ruleAllows(r.level, act)) return { ok: true };
    track("rules_held", { act, level: r.level });
    return { ok: false, text: holdBackLine(r, act) };
  } catch (e) {
    // the student set rules for a class and they couldn't be read: hold back, never wave it through (RC4)
    bb("rules", "check_failed", { error: (e as Error).message.slice(0, 120) });
    return { ok: false, text: COULDNT.rules };
  }
});

/** Something dropped on the frog: open it so Milo can see it (files from Finder, links). */
ipcMain.handle("milo:open-dropped", async (_e, what: { path?: string; url?: string }) => {
  if (what?.url && /^https?:\/\//i.test(what.url)) {
    await shell.openExternal(what.url);
    return { ok: true };
  }
  if (what?.path && typeof what.path === "string") {
    const err = await shell.openPath(what.path);
    return err ? { ok: false, text: err } : { ok: true };
  }
  return { ok: false, text: "I couldn't open that." };
});

// ---------- quiz -----------------------------------------------------------------------------
ipcMain.handle("milo:quiz", async (_e, focus: string) => {
  const theirs = await theirTestNow();
  if (theirs) return theirs;
  const cap = await captureScreen();
  if (!cap.ok) return cap;
  const fj = await focusedJpeg(cap.shot, 1568, String(focus ?? ""));
  if (fj.ask) return ASKED;
  const small = fj.small;
  const r = await makeQuiz(small.b64, small.size, 6, focus || "");
  if (!r.ok) return r;
  const questions = (r.data.questions ?? [])
    .filter((q) => q && Array.isArray(q.choices) && q.choices.length >= 2)
    .map((q) => ({ ...q, choices: q.choices.slice(0, 4), correct: Math.max(0, Math.min(3, Math.round(q.correct))) }));
  return { ok: true, topic: r.data.topic || "Quiz", questions };
});

// ---------- daily brief ------------------------------------------------------------------------
ipcMain.handle("milo:brief", async (_e, dataUrl: string, pageText?: string) => {
  // The portal snapshot arrives as a big PNG: shrink it to a JPEG the model reads well.
  const img = nativeImage.createFromDataURL(String(dataUrl));
  const b64 = img.isEmpty() ? String(dataUrl).replace(/^data:image\/\w+;base64,/, "") : toJpeg(img, 1800).b64;
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  return readBrief(b64, today, typeof pageText === "string" ? pageText.slice(0, 20000) : "");
});

// ---------- research ----------------------------------------------------------------
let researchAbort: AbortController | null = null;
/** report: a written report with sources, saved in the library under its class. chrome: they named Chrome, so the pages open there. */
ipcMain.handle("milo:research", async (_e, question: string, history?: { q: string; a: string }[], how?: { report?: boolean; chrome?: boolean; course?: string }) => {
  researchAbort?.abort();
  const mine = (researchAbort = new AbortController());
  if (how?.report) {
    const tell = (ev: ResearchEvent) => researchAbort === mine && overlay && !overlay.isDestroyed() && overlay.webContents.send("milo:research-event", ev);
    const q = String(question ?? "").slice(0, 1500);
    const klass = (how.course ? classNamed(String(how.course)) : null) ?? classNamed(q);
    const did1 = await bigJob("research", undefined, async () => mine.signal.aborted ? null : runReport(q, klass?.name ?? "", (s) => tell("step" in s ? { type: "status", text: s.step } : { type: "sources", items: s.sources }), mine.signal), (x): How => (!x ? "stopped" : "error" in x ? "failed" : "done"));
    if (!did1.ok) return tell({ type: "error", text: refusedText("research", did1.refused) }), true;
    const r = did1.value;
    if (!r) return true; // stopped: whoever stopped it has said so
    if ("error" in r) return tell({ type: "error", text: andSay(r.error, did1.note) }), true;
    const text = reportText(r);
    const note = addNote({ title: r.title, course: klass?.name ?? "", body: text });
    const saved = !!note;
    if (how.chrome) for (const s of r.sources.filter((x) => x.opened).slice(0, 3)) if (!mine.signal.aborted) await openUrl(s.url).catch(() => {});
    if (mine.signal.aborted) return true;
    tell({ type: "done", answer: r.lead, top: r.sources[0]?.url ?? null, live: true, report: { text, course: klass?.name ?? "", saved, sources: r.sources.length, opened: r.opened } });
    return true;
  }
  if (how?.chrome) void openUrl(`https://www.google.com/search?q=${encodeURIComponent(String(question ?? "").slice(0, 300))}`).catch(() => {});
  const h = Array.isArray(history) ? history.filter((t) => t && typeof t.q === "string").map((t) => ({ q: String(t.q).slice(0, 2000), a: String(t.a ?? "").slice(0, 4000) })) : [];
  await research(question, (ev) => overlay?.webContents.send("milo:research-event", ev), mine.signal, h);
  return true;
});
ipcMain.on("milo:research-stop", () => researchAbort?.abort());

let buildAbort: AbortController | null = null;
ipcMain.handle("milo:build", async (_e, request: string) => {
  buildAbort?.abort();
  const mine = (buildAbort = new AbortController()), tell = (ev: BuildEvent) => overlay?.webContents.send("milo:build-event", ev);
  let bad = "", made = false;
  const r = await bigJob("other", undefined, async () => mine.signal.aborted ? undefined : buildTool(request, (ev) => (ev.type === "error" ? (bad = ev.text) : ((made ||= ev.type === "done"), tell(ev))), mine.signal), (): How => (made ? "done" : mine.signal.aborted ? "stopped" : "failed"));
  // (an error is told once it is known if it was given back)
  if (mine.signal.aborted && !r.ok) return true; // (stopped, or another one is on its way)
  if (!r.ok) tell({ type: "error", text: refusedText("other", r.refused) });
  else if (bad) tell({ type: "error", text: andSay(bad, r.note) });
  return true;
});
ipcMain.on("milo:build-stop", () => buildAbort?.abort());
ipcMain.on("milo:open-url", (_e, url: string) => {
  if (/^https?:\/\//.test(url)) openUrl(url);
});

ipcMain.handle("milo:check", (_e, lesson: TeachResult, answer: string) => checkAnswer(lesson, answer));
ipcMain.handle("milo:practice", (_e, lesson: TeachResult) => makePractice(lesson));
ipcMain.handle("milo:stt", async (_e, audio: ArrayBuffer) => {
  // Only audio the student aimed at Milo gets here (push-to-talk, a follow-up, or "Milo" heard ON this Mac first).
  // No clip and no words in the log: the app logs the words once it knows they were for Milo.
  const r = await transcribe(audio);
  bb("ears", "transcript", { ok: r.ok, chars: r.text.length });
  return r;
});
// "Hey Milo" is heard ON this Mac (whisper.cpp): nothing leaves the Mac until it says "Milo".
onQuickFail(() => bb("ears", "whisper_quick_off", {})); // this Mac's whisper refused the quick settings: the normal ones from now on
// The quick way heard words on this Mac once: remembered across launches, so noise can't switch it off later.
const quickOkFile = () => path.join(app.getPath("userData"), "whisper-quick-ok");
try {
  // (only this version's own proof: an update proves itself again. Dec 8 review.)
  if (quickProofOk(fs.readFileSync(quickOkFile(), "utf8"), app.getVersion())) quickState.trust();
} catch {
  /* not proven yet: it proves itself again */
}
onQuickProven(() => {
  bb("ears", "whisper_quick_proven", {});
  try {
    fs.writeFileSync(quickOkFile(), quickProof(app.getVersion()));
  } catch {
    /* proven for this launch only */
  }
});
// hands-free just turned on: ready the on-device name check now (it re-checks its model once per launch)
ipcMain.handle("milo:wake-prepare", () => void localEars.prepare());
ipcMain.handle("milo:wake-check", async (_e, wav: ArrayBuffer, cmds?: unknown) => {
  if (!(wav instanceof ArrayBuffer)) return "no";
  const ctx = ctxFromIpc(cmds); // (src/main/wakeGate.ts: the same five fields, plus L3's answer window when the mic sent one, and W2's answering only as true)
  const r = await checkWake(Buffer.from(new Uint8Array(wav)), { local: localEars, log: (ev, d) => bb("ears", ev, d) }, ctx);
  if (r === "unavailable") localEars.prepare(); // first hands-free use: fetch the on-device model in the background
  return r;
});
// The wake engine: Milo's own "Milo" model, on this Mac, every 80 ms while hands-free waits (src/main/wakeEngine.ts).
// It loads on the first frame; any failure answers { ok: false } and the mic uses the whisper check above.
const wakeEngine = new WakeEngine({
  dir: wakeModelDir({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() }),
  log: (ev, d) => bb("ears", ev, d),
});
ipcMain.handle("milo:wake-feed", async (_e, pcm: ArrayBuffer, at: number) => {
  if (!(pcm instanceof ArrayBuffer) || pcm.byteLength % 4 || !Number.isFinite(at)) return { ok: false, why: "bad_input" };
  return wakeEngine.feed(new Float32Array(pcm), at);
});
ipcMain.on("milo:wake-reset", () => wakeEngine.reset());

// Logs from the overlay (what the mic did, what Milo decided, when he spoke).
ipcMain.on("milo:log", (_e, src: string, ev: string, data: Record<string, unknown>) => {
  if (typeof src === "string" && typeof ev === "string") bb(src.slice(0, 20), ev.slice(0, 60), data && typeof data === "object" ? data : {});
});
// "Milo, that was wrong" / Cmd+Shift+B: mark the moment so it's easy to find.
ipcMain.handle("milo:log-flag", (_e, note?: string) => {
  bb("user", "FLAG", { note: typeof note === "string" ? note : "" });
  rec?.flag(typeof note === "string" ? note : "");
  return { file: LOG_FILE, dir: LOG_DIR };
});
ipcMain.on("milo:open-logs", () => shell.showItemInFolder(LOG_FILE));
// A line that may not have been for Milo just came in: keep words out of the log for a while (blackbox.ts).
ipcMain.on("milo:log-quiet", (_e, ms: number) => quietWords(Number(ms) || 0));

// ---------- smart ears (Deepgram Flux) + free voice rendered to audio ----------
onFlux((ev) => overlay?.webContents.send("milo:flux-event", ev));
ipcMain.handle("milo:flux-available", () => fluxAvailable());
ipcMain.handle("milo:flux-open", () => openFlux());
ipcMain.on("milo:flux-audio", (_e, pcm: ArrayBuffer) => {
  if (pcm instanceof ArrayBuffer || ArrayBuffer.isView(pcm)) sendAudio(pcm instanceof ArrayBuffer ? pcm : (pcm as Uint8Array).buffer as ArrayBuffer);
});
ipcMain.on("milo:flux-force", () => forceEndTurn());
ipcMain.on("milo:flux-close", () => closeFlux());
// Audio clips: only in debug mode (MILO_DEBUG_CLIPS=1, off by default), only for lines said TO Milo, no words logged.
ipcMain.on("milo:save-clip", (_e, wav: ArrayBuffer, _note?: string, addressed?: boolean) => {
  if (!(wav instanceof ArrayBuffer) || !clipsOn(addressed === true)) return;
  bb("ears", "clip", { clip: saveClip(wav) });
});
// Clips and session logs saved by older versions (they could hold other people talking): offered once, deleted
// only on the student's click (only those files, in those two folders, nothing else).
ipcMain.handle("milo:clips-info", () => ({ count: clipCount(), logs: oldLogCount() }));
ipcMain.handle("milo:clips-delete", () => {
  const n = deleteClips();
  const logs = deleteOldLogs();
  bb("ears", "clips_deleted", { count: n, logs });
  return n + logs;
});
ipcMain.handle("milo:bridge-status", () => bridgeConnected() || (extensionTooOld() ? "old" : false));

registerLibrary();
registerDue();
// ---------- "What Milo did": the timeline, and how each kind of thing gets undone ----------
registerActivity();
// The homework he just answered: its name and its class, as D2L has them. (The overlay sends the answers; it doesn't know either.)
registerWork(async (whole) => {
  const of = whole && lastPick && Date.now() - lastPick.at < 10 * 60_000 ? lastPick.of : "", at = topicOf(of), where = courseOf(of);
  if (!where) return { of };
  const list = await courses(where.origin).catch(() => []), course = list.find((c) => c.id === where.course)?.short ?? "";
  const about = at ? await d2lOptional<{ Title?: string }>(at.origin, `/d2l/api/le/${D2L_LE}/${at.course}/content/topics/${at.topic}`).catch(() => null) : null;
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), name = plain(course);
  const mine = name ? loadClasses().classes.find((k) => plain(k.name) === name || name.startsWith(plain(k.name)) || plain(k.name).startsWith(name)) : undefined;
  return { of, title: (about?.Title ?? "").replace(/\.(pdf|docx?)$/i, ""), course, classId: mine?.id ?? null };
});
// ---------- The heart: what Milo knows about one class (src/main/classMemory.ts reads what is already on this Mac) ----------
const classAbout = (id: string): ClassMemory | null => {
  const all = loadClasses().classes, k = all.find((c) => c.id === id);
  if (!k) return null;
  const states = topicStates(k.id);
  return joinClass({
    klass: k,
    others: all.filter((c) => c.id !== k.id).map((c) => c.name),
    states,
    weak: weakTopics(states, 5),
    due: dueTopics(states, Date.now()),
    work: work.list(),
    notes: allNotes(),
    sets: listItems({ classId: k.id, app: "study" }),
    files: (loadIndex(k.id)?.files ?? []).map((f) => f.title),
  });
};
/** Lines for a prompt. Only with the new Home base, where the student can see the same list on the class page. */
const classLines = (id: string): string => {
  try {
    return withEnv(prefs()).newHome ? classBrief(classAbout(id)) : "";
  } catch {
    return ""; // a broken file never stops a tool
  }
};
ipcMain.handle("milo:class-about", (_e, id: string) => classAbout(String(id)));
setClassMemo((text) => {
  const k = classNamed(text);
  return k ? classLines(k.id) : "";
});
registerOwnVoice(() => withEnv(prefs()).newHome === true);
registerFriends(
  () => withEnv(prefs()).newHome === true,
  {
    about: (name) => {
      const k = loadClasses().classes.find((c) => c.name.toLowerCase() === name.trim().toLowerCase()), m = k && classAbout(k.id);
      return { strong: m?.strong.slice(0, 5) ?? [], weak: m?.weak.slice(0, 5) ?? [] };
    },
    classes: () => loadClasses().classes.map((c) => ({ id: c.id, name: c.name })),
    name: () => String(getProfile().name ?? "").trim().split(/\s+/)[0] ?? "",
    self: () => { const p = getProfile(); return { name: String(p.name ?? "").trim(), school: String(p.school ?? "").trim(), facts: (["name", "school", "major", "minor", "year", "email", "school_email", "phone"] as const).flatMap((k) => (p[k] ? [`${k.replace("_", " ")}: ${p[k]}`] : [])).join("\n") }; },
    held: (act, ...about) => {
      try {
        const rules = loadRules(), r = Object.keys(rules).length ? ruleFor(rules, ...about) : null;
        return !r || ruleAllows(r.level, act) ? "" : holdBackLine(r, act);
      } catch {
        return COULDNT.rules; // (rules that can't be read hold back, they never wave it through)
      }
    },
    step: (what, text, done) => toHome("milo:paper-progress", done ? { stage: "done", text: "Done", quiet: true } : { stage: "writing", text, what }),
    addToClass: async (id, name, buf) => {
      if (!loadClasses().classes.some((c) => c.id === id)) return { ok: false, why: "Pick one of your classes first." };
      const r = await addOwnFile(id, name, buf);
      if (r.ok) remakeMap(id);
      return r.ok ? { ok: true, title: r.title } : { ok: false, why: r.why };
    },
  }
);
// ---------- Home base: the same agent as the frog, in a real window ----------
ipcMain.handle("milo:open-home", () => void openHome(isDev));
// typed in Home base -> the frog's command router (one agent); Milo's words come back as echoes
ipcMain.on("milo:home-route", (_e, text: string) => {
  const ask = String(text ?? "").slice(0, 40_000); // (Home says so when something is longer)
  const pass = () => void (overlay && !overlay.isDestroyed() && overlay.webContents.send("milo:route-text", ask));
  if (isPaused()) pass();
  else asideFor(ask, pass);
});
ipcMain.on("milo:home-action", (_e, a: unknown) => overlay?.webContents.send("milo:home-action", a));
whenHomeGone(() => (phoneHomeGone(), overlay) && !overlay.isDestroyed() && overlay.webContents.send("milo:home-action", { kind: "where", here: false })); // (one Milo: he is on the screen again)
ipcMain.on("milo:home-talk", () => !isPaused() && overlay?.webContents.send("milo:talk"));
ipcMain.on("milo:echo", (_e, kind: string, payload: unknown) => {
  if (kind === "said" && typeof payload === "string") convo.said(payload); // every line Milo says is a turn
  if (kind === "at_it") phoneMiloBusy(!!(payload as { on?: unknown } | null)?.on);
  toHome("milo:echo", { kind: String(kind), payload });
});
// The class list's grades. The last good ones are kept on disk, so a slow D2L, a sign-in that ran out or Chrome
// being closed never blanks them: Home shows what it last knew and fills in fresh numbers when D2L answers.
type HomeGrade = { name: string; grade: number | null };
const gradeFile = () => path.join(app.getPath("userData"), "home-grades.json");
let gradeCache = readSafe<{ at: number; portal: string; list: HomeGrade[] }>(gradeFile);
ipcMain.handle("milo:home-grades", async (_e, portal: string, fresh?: boolean) => {
  const p = String(portal ?? "");
  if (!p) return [];
  const last = gradeCache?.portal === p ? gradeCache.list : [];
  if (!fresh && gradeCache && gradeCache.portal === p && Date.now() - gradeCache.at < 30 * 60e3 && last.some((x) => x.grade != null)) return last;
  const t0 = Date.now();
  try {
    let failed = 0;
    const one = (c: Course) =>
      Promise.race([d2lSheet(p, c), new Promise<null>((ok) => setTimeout(() => ok(null), 25000))])
        .then((d) => d?.sheet.current_percent ?? null)
        .catch(() => (failed++, null));
    const read = await Promise.all((await d2lCourses(p)).filter((c) => !/ Lab$/.test(c.short)).map(async (c) => ({ name: c.short, grade: await one(c) })));
    // a class that couldn't be read this time keeps its last known grade
    const list = read.map((x) => (x.grade == null ? { ...x, grade: last.find((y) => y.name === x.name)?.grade ?? null } : x));
    if (list.some((x) => x.grade != null) || !last.length) {
      gradeCache = { at: Date.now(), portal: p, list };
      try {
        writeSafe(gradeFile(), JSON.stringify(gradeCache));
      } catch {
        /* not fatal */
      }
    }
    bb("home", "grades", { n: list.length, known: read.filter((x) => x.grade != null).length, kept: list.filter((x, i) => x.grade != null && read[i].grade == null).length, failed, ms: Date.now() - t0 });
    return list;
  } catch (e) {
    bb("home", "grades_failed", { error: (e as Error).message.slice(0, 100), showing: last.length, ms: Date.now() - t0 });
    return last;
  }
});
// Tester feedback: one tap, their words + the last few event names (never what they said or saw).
ipcMain.handle("milo:feedback", async (_e, message: string, kind?: string) => {
  const ok = await sendFeedback(String(message ?? ""), { email: account().email || undefined, kind: kind ? String(kind) : "feedback", recent: recentEvents() });
  bb("feedback", "sent", { ok, kind });
  return { ok, text: ok ? "Thanks! Jake will see that." : "I couldn't send that. Check your internet and try again." };
});
// "Milo got this wrong": the flagged exchange only, masked, after the student's one-time yes (src/main/wrongReport.ts).
const wrongDeps = (): ReportDeps => ({
  consented: () => prefs().reportConsent > 0,
  version: app.getVersion(),
  post: async (route, body) => {
    const r = await backend(route, { body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (!r) return null;
    return { status: r.status, data: await r.json().catch(() => ({})) };
  },
});
ipcMain.handle("milo:wrong-consent", (_e, yes?: boolean) => {
  if (yes === true) setPrefs({ reportConsent: Date.now() });
  else if (yes === false) setPrefs({ reportConsent: 0 });
  return { consented: prefs().reportConsent > 0, text: CONSENT_TEXT, version: app.getVersion() };
});
ipcMain.handle("milo:wrong-send", async (_e, input: ReportInput) => {
  const r = await sendWrongReport(input ?? { student: "", milo: "" }, wrongDeps());
  bb("wrong_report", r.ok ? "sent" : "not_sent", { feature: String(input?.feature ?? "").slice(0, 40), needConsent: !!r.needConsent, withCorrection: !!String(input?.correction ?? "").trim() });
  return r;
});
ipcMain.handle("milo:wrong-list", () => listWrongReports(wrongDeps()));
ipcMain.handle("milo:wrong-delete", async (_e, id: string) => {
  const r = await deleteWrongReport(String(id ?? ""), wrongDeps());
  bb("wrong_report", r.ok ? "deleted" : "delete_failed", {});
  return r;
});
activity.onUndo("calendar_delete", async (d) => calendarDelete(String(d.id)));
activity.onUndo("calendar_delete_many", async (d) => {
  for (const id of (Array.isArray(d.ids) ? d.ids : []) as string[]) await calendarDelete(String(id));
});
activity.onUndo("draft_delete", async (d) => gmailDeleteDraft(String(d.draftId)));
activity.onUndo("memory_forget", async (d) => forget(String(d.fact)));
activity.onUndo("note_delete", async (d) => forgetLectureNote(String(d.noteId)));
activity.onUndo("classes_restore", async (d) => {
  const s = loadClasses();
  saveClasses({ classes: d.classes as Klass[], active: s.active });
});
// ---------- Classes follow D2L: same ids and colors (filed work stays put), D2L's real names ----------
ipcMain.handle("milo:classes-sync", async (_e, portal: string) => {
  try {
    const list = await d2lCourses(String(portal));
    if (!list.length) return { ok: false, changed: false };
    const before = loadClasses();
    const r = mergeD2l(before.classes, list, SUBJECT_WORDS, COLORS, (i) => `d2l${Date.now().toString(36)}${i}`);
    const changed = JSON.stringify(r.classes) !== JSON.stringify(before.classes);
    if (!changed) return { ok: true, changed: false, added: [], renamed: [], more: r.more };
    saveClasses({ classes: r.classes, active: before.active });
    did({ kind: "classes", title: `Matched your classes to D2L${r.added.length ? ` (added ${r.added.join(", ")})` : ""}`, detail: r.renamed.map((x) => `${x.from} → ${x.to}`).join("\n"), undo: { type: "classes_restore", data: { classes: before.classes } } });
    bb("classes", "d2l_sync", { added: r.added.length, renamed: r.renamed.length });
    return { ok: true, changed: true, added: r.added, renamed: r.renamed, names: r.classes.map((c) => c.name), more: r.more };
  } catch (e) {
    return { ok: false, changed: false, text: (e as Error).message };
  }
});
// ---------- Lecture listener: saved to disk every 2 minutes, transcribed with retries, notes after class ----------
ipcMain.handle("milo:lecture-file", (_e, lectureId: string, said: string) => fileLecture(String(lectureId), String(said ?? "")));
ipcMain.handle("milo:lecture-start", async (_e, said: string, confirmed?: boolean) => {
  const m = await startLecture(String(said ?? ""), confirmed === true);
  if ("blocked" in m) {
    track("lecture_blocked", { why: m.blocked });
    return { id: "", course: m.course, startedAt: 0, blocked: m.blocked, classId: m.classId ?? null };
  }
  track("lecture_start", { course: !!m.course });
  return { id: m.id, course: m.course, startedAt: m.startedAt };
});
/** The student answered "does this class allow recording?". Remembered per class so Milo asks once. */
ipcMain.handle("milo:lecture-allow", (_e, classId: string | null, allowed: boolean) => {
  track("lecture_allow", { allowed: !!allowed, known: !!classId });
  if (!classId) return true;
  const p = prefs();
  if (allowed) setPrefs({ okRecord: [...p.okRecord, String(classId)] });
  else setPrefs({ noRecord: [...p.noRecord, String(classId)] });
  return true;
});
ipcMain.handle("milo:lecture-discard", () => {
  const r = discardLecture();
  if (r.ok) track("lecture_discarded", { remembered: r.remembered });
  return r;
});
ipcMain.handle("milo:lecture-chunk", (_e, id: string, n: number, wav: ArrayBuffer) => addChunk(String(id), Number(n), wav));
ipcMain.handle("milo:lecture-now", () => lectureNow());
ipcMain.handle("milo:lecture-stop", async () => {
  const r = await finishLecture();
  if (r.ok && r.noteId) {
    did({ kind: "doc", title: `Took notes on a lecture: ${r.title} (${r.minutes})`, detail: `${r.flashcards} flashcards${r.alerts ? `, ${r.alerts} things the professor flagged` : ""}`, undo: { type: "note_delete", data: { noteId: r.noteId } }, proof: { level: "confirmed", how: "Saved your notes and flashcards on this Mac." } });
    track("lecture_done", { cards: r.flashcards, alerts: r.alerts });
  } else track("lecture_failed", {});
  return r;
});
setTimeout(() => void finishLeftovers().catch(() => {}), 60e3); // a class that ended while Milo was closed or offline
activity.onUndo("app_quit", async (d) => {
  await quitApp(String(d.app));
});
onRemember((fact, how) =>
  did({ kind: "memory", title: how === "asked" ? `Remembered: ${fact}` : `Learned about you: ${fact}`, undo: { type: "memory_forget", data: { fact } } })
);
registerKit({
  about: classLines,
  homeworkTab,
  homeworkProblem,
  captureJpeg: async () => {
    const cap = await captureScreen();
    return cap.ok ? toJpeg(cap.shot.full, 1568).b64 : null;
  },
  frontApp: () => frontApp(),
  pressKeys: (k) => pressKeys(k),
  setOverlayFocusable: (on) => overlay?.setFocusable(on),
  activeTab: (a) => activeTab(a),
  windowTitle: () => frontWindow().then((w) => w.title),
  courses: (portal) => courses(portal),
});
// Today's 10 is built ahead: soon after the start, then looked at again now and then (a new day, a pause that is over, a
// build that failed). prebuild() itself keeps to once a day.
setTimeout(() => {
  void prebuild();
  setInterval(() => void prebuild(), 15 * 60e3);
}, 90e3);

// "Milo, look at my screen and find out when my next exam is": answer from the page text (Chrome) + a screenshot.
ipcMain.handle("milo:screen-ask", async (_e, question: string) => {
  const q = String(question ?? "").slice(0, 500);
  const theirs = await theirTestNow(q);
  if (theirs) return theirs;
  const front = await frontApp().catch(() => "");
  let page: { text?: string; url?: string; title?: string; canvasHeavy?: boolean } | null = null;
  if (bridgeConnected() && /Google Chrome|Electron|Milo/i.test(front)) {
    page = await ext("snapshot", { max: 20 }, 8000).catch(() => null);
  }
  const cap = await captureScreen();
  const fj = cap.ok ? await focusedJpeg(cap.shot, 1568, q) : null;
  if (fj?.ask) return ASKED;
  const jpeg = fj ? fj.small.b64 : undefined;
  if (!jpeg && !page?.text) return { ok: false, text: cap.ok ? "I couldn't see your screen." : cap.text };
  bb("screen", "ask", { q, front, usedPage: !!page?.text, url: page?.url });
  return askScreen(q, { jpeg, pageText: page?.canvasHeavy ? undefined : page?.text, url: page?.url, title: page?.title });
});
// "Start my homework": read the assignment that's open (page text + screenshot) and make a game plan.
ipcMain.handle("milo:gameplan", async (_e, hint: string, brief?: { text: string; url: string; title: string }) => {
  // read straight from D2L (Start on an assignment): no screen needed
  if (brief?.text) {
    const r = await makeGamePlan({ hint: String(hint ?? "").slice(0, 300), pageText: brief.text, url: brief.url, title: brief.title });
    if (r.ok) bb("homework", "plan", { found: r.data.found, title: r.data.title, steps: r.data.steps.length, minutes: r.data.total_minutes, from: "d2l" });
    return r;
  }
  const theirs = await theirTestNow();
  if (theirs) return theirs;
  const front = await frontApp().catch(() => "");
  let page: { text?: string; url?: string; title?: string; canvasHeavy?: boolean } | null = null;
  if (bridgeConnected() && /Google Chrome/i.test(front)) page = await ext("snapshot", { max: 30 }, 8000).catch(() => null);
  const cap = await captureScreen();
  const jpeg = cap.ok ? toJpeg(cap.shot.full, 1568).b64 : undefined;
  if (!jpeg && !page?.text) return { ok: false, text: cap.ok ? "I couldn't see your screen." : cap.text };
  bb("homework", "plan_start", { front, usedPage: !!page?.text, url: page?.url });
  const r = await makeGamePlan({ hint: String(hint ?? "").slice(0, 300), jpeg, pageText: page?.canvasHeavy ? undefined : page?.text, url: page?.url, title: page?.title });
  if (r.ok) bb("homework", "plan", { found: r.data.found, title: r.data.title, steps: r.data.steps.length, minutes: r.data.total_minutes });
  return r;
});
ipcMain.handle("milo:mac-say", (_e, text: string) => macSpeak(String(text ?? "")));
ipcMain.handle("milo:hands-access", () =>
  smokeOn() ? false : process.platform === "darwin" ? systemPreferences.isTrustedAccessibilityClient(true) : true
);
// ---------- first-run setup: permissions ----------
const PANE: Record<string, string> = {
  mic: "Privacy_Microphone",
  screen: "Privacy_ScreenCapture",
  hands: "Privacy_Accessibility",
  automation: "Privacy_Automation",
};
const openPane = (kind: string) => shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${PANE[kind] ?? "Privacy"}`);
/** Which of the permissions Milo needs are on. */
ipcMain.handle("milo:perms", () => {
  if (process.platform !== "darwin") return { mic: true, screen: true, hands: true };
  return {
    mic: systemPreferences.getMediaAccessStatus("microphone") === "granted",
    screen: systemPreferences.getMediaAccessStatus("screen") === "granted",
    hands: systemPreferences.isTrustedAccessibilityClient(false),
  };
});
/** At startup: is everything Milo needs actually working? Problems are said up front, not mid-question. */
ipcMain.handle("milo:startup-check", async (_e, portal?: string) => {
  if (portal) lastPortal = String(portal);
  if (selfTestOn() || jobBenchOn() || smokeOn()) return { problems: [] };
  const problems: { kind: string; text: string }[] = [];
  if (process.platform === "darwin") {
    const who = app.isPackaged ? "Milo" : "Terminal";
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") problems.push({ kind: "screen", text: `I can't see your screen. In System Settings, Privacy and Security, Screen Recording, turn on ${who}, then restart me.` });
    if (!systemPreferences.isTrustedAccessibilityClient(false)) problems.push({ kind: "hands", text: `I can't click or type for you. In System Settings, Privacy and Security, Accessibility, turn on ${who}.` });
    if (systemPreferences.getMediaAccessStatus("microphone") !== "granted") problems.push({ kind: "mic", text: `I can't hear you. In System Settings, Privacy and Security, Microphone, turn on ${who}.` });
  }
  if (portal) {
    const c = await d2lCheck(String(portal)).catch(() => ({ ok: false, signin: false, text: "" }));
    if (!c.ok && c.signin) problems.push({ kind: "d2l", text: "" }); // the renderer walks them through it (Chrome first)
  }
  bb("startup", "check", { problems: problems.map((p) => p.kind) });
  return { problems };
});
/** The checkup: every connection Milo needs, probed for real, as a checklist with one-tap fixes (checkup.ts). */
async function probeCheckup(portal: string): Promise<Probe> {
  const mac = process.platform === "darwin";
  const signedIn = account().signedIn;
  const devKey = !!process.env.ANTHROPIC_API_KEY;
  const [aiServer, d2l, google, chromeRunning] = await Promise.all([
    devKey || !signedIn
      ? Promise.resolve(null)
      : (async () => {
          // one miss right after the Mac wakes is normal (wifi still joining): try twice before calling it broken
          const once = () =>
            fetch(`${SUPABASE_URL}/functions/v1/milo/health`, { headers: { Authorization: `Bearer ${SUPABASE_ANON}`, apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(8000) })
              .then(async (r) => (r.ok ? !!((await r.json()) as { anthropic?: boolean }).anthropic : false))
              .catch(() => null);
          const first = await once();
          if (first === true) return true;
          await new Promise((res) => setTimeout(res, 4000));
          return once();
        })(),
    portal ? d2lCheck(portal).then((c) => ({ ok: c.ok, signin: c.signin })).catch(() => ({ ok: false, signin: false })) : Promise.resolve(null),
    (async () => {
      await refreshGoogleConfig().catch(() => false);
      const s = googleStatus();
      if (!s.connected) return { ready: s.ready, connected: false, works: null, reconnect: false };
      try {
        await calendarBusy(1);
        return { ready: true, connected: true, works: true, reconnect: false };
      } catch (e) {
        return { ready: true, connected: true, works: false, reconnect: e instanceof GoogleNotConnected };
      }
    })(),
    mac ? isRunning("Google Chrome").catch(() => false) : Promise.resolve(false),
  ]);
  // Chrome running with no windows: its helper may be asleep, and that's fine until a page is open
  const chromeWindows = chromeRunning && !bridgeConnected() ? await chromeWindowCount() : 1;
  return {
    devKey,
    signedIn,
    aiServer,
    portal,
    d2l,
    google,
    chrome: { running: !!chromeRunning, extension: bridgeConnected(), windows: chromeWindows, tooOld: extensionTooOld() },
    paused: pauseState().on,
    perms: mac
      ? { screen: systemPreferences.getMediaAccessStatus("screen") === "granted", hands: systemPreferences.isTrustedAccessibilityClient(false), mic: systemPreferences.getMediaAccessStatus("microphone") === "granted" }
      : { screen: true, hands: true, mic: true },
  };
}
ipcMain.handle("milo:checkup", async (_e, portal?: string) => {
  const items = checklist(await probeCheckup(String(portal ?? "")));
  const bad = problems(items).map((i) => i.id);
  track("checkup", { bad: bad.join(",") || "none", n_bad: bad.length });
  bb("checkup", "ran", { bad });
  return items;
});
/** One-tap fixes that main can do itself (the page handles sign-in and D2L). */
ipcMain.handle("milo:checkup-fix", async (_e, kind: FixKind) => {
  track("checkup_fix", { kind });
  if (kind === "google") return googleConnect();
  if (kind === "unpause") {
    setPause(false);
    return { ok: true, text: "I'm back on." };
  }
  if (kind === "chrome") {
    await openApp("Google Chrome").catch(() => {});
    if (!bridgeConnected()) await shell.openPath(extensionDirs()[0]).catch(() => "");
    return { ok: true, text: bridgeConnected() ? "Chrome's connected." : extensionTooOld() ? EXTENSION_OLD : "Opened Chrome. If the helper still isn't connected, turn on Milo's extension in Chrome (chrome://extensions)." };
  }
  return { ok: false, text: "" };
});
/** Turn one on: the system prompt if macOS still allows asking, otherwise the exact Settings page. */
ipcMain.handle("milo:perm-ask", async (_e, kind: string) => {
  if (smokeOn()) return false; // smoke test: nobody is there to answer a macOS prompt
  if (process.platform !== "darwin") return true;
  bb("setup", "perm_ask", { kind });
  if (kind === "mic") {
    if (systemPreferences.getMediaAccessStatus("microphone") === "not-determined") return systemPreferences.askForMediaAccess("microphone");
    await openPane("mic");
  } else if (kind === "screen") {
    // asking for one tiny capture puts Milo in the Screen Recording list, so the student just flips the switch
    await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 16, height: 16 } }).catch(() => []);
    await openPane("screen");
  } else if (kind === "hands") {
    if (!systemPreferences.isTrustedAccessibilityClient(true)) await openPane("hands");
  } else if (kind === "automation") {
    // a harmless question to System Events triggers the "Milo wants to control…" prompt once
    await new Promise((r) => execFile("osascript", ["-e", 'tell application "System Events" to get name of first process'], () => r(null)));
  }
  return true;
});
/** Screen Recording only takes effect after a restart. */
ipcMain.handle("milo:relaunch", async () => {
  bb("setup", "relaunch", {});
  restartMilo();
});
const restartMilo = () => {
  if (updateReady() && installUpdate()) return; // (it opens the new one itself)
  app.relaunch();
  app.quit(); // the normal capped quit (quit.ts): mic closed, voice freed, gone within 3s, then the new copy starts
};
// Someone else signed in on this Mac: start again with their own things (after a moment, so the answer is seen)
onOtherStudent(() => setTimeout(restartMilo, 2500));

ipcMain.handle("milo:mic-access", async () => {
  if (smokeOn()) return smokeFakeMic(); // smoke test: never ask macOS; the mic is Chromium's fake device
  if (process.platform !== "darwin") return true;
  if (systemPreferences.getMediaAccessStatus("microphone") === "granted") return true;
  return systemPreferences.askForMediaAccess("microphone");
});
ipcMain.handle("milo:tts", (_e, text: string, urgent?: boolean, around?: { previous?: string; next?: string }) => speak(text, !!urgent, around ?? {}));

// ---------- account + memory ----------
ipcMain.handle("milo:account", () => account());
ipcMain.handle("milo:account-ensure", async () => (await ensureAccount().catch(() => false)) && account().signedIn);
ipcMain.handle("milo:account-send", (_e, email: string) => sendCode(email));
ipcMain.handle("milo:account-verify", (_e, email: string, code: string) => {
  return verifyCode(email, code); // (onAccountChange below does the rest)
});
ipcMain.handle("milo:account-signout", async () => {
  await phone.off(); // (their phone can't send work here any more)
  if (!signOut()) return account(); // (still signed in: the button says so)
  forgetClassContext();
  drafts.clear();
  track("sign_out");
  toOverlay("milo:account-changed", undefined);
  return account();
});
ipcMain.handle("milo:account-delete", async (_e, words: string) => {
  const r = await deleteAccount(String(words ?? ""), () => phone.off());
  if (r.ok) (forgetClassContext(), drafts.clear(), toOverlay("milo:account-changed", undefined));
  return r;
});
// Signed in (by link or code), a guest account made, or a sign-in that ran out: catch up and tell both windows.
onAccountChange(() => {
  forgetClassContext(); // maybe someone else on this Mac now
  drafts.clear();
  const id = userId();
  if (id) identify(id);
  toOverlay("milo:account-changed", undefined);
  void syncMemories().catch(() => {});
});
// ---------- lock-in mode ----------
ipcMain.handle("milo:focus-start", (_e, minutes: number) => {
  startFocus((st) => overlay?.webContents.send("milo:focus-state", st));
  const m = Math.max(5, Math.min(240, Math.round(Number(minutes) || 25)));
  track("lockin_start", { minutes: m });
  return planBlocks(m);
});
ipcMain.handle("milo:focus-stop", () => {
  stopFocus();
  return true;
});
ipcMain.handle("milo:focus-allow", (_e, label: string) => {
  allowForSession(String(label || "").slice(0, 40));
  return true;
});
ipcMain.handle("milo:focus-back", () => backToWork());
ipcMain.handle(
  "milo:focus-save",
  async (_e, s: { topic?: string; plannedMinutes: number; focusedSeconds: number; slips: number; longestStreakSeconds: number; completed: boolean; startedAt: string }) => {
    track("lockin_done", { minutes: Math.round(s.focusedSeconds / 60), slips: s.slips, completed: s.completed });
    if (!userId()) return false;
    const r = await rest("focus_sessions", {
      method: "POST",
      prefer: "return=minimal",
      body: {
        topic: s.topic?.slice(0, 60) || null,
        planned_minutes: Math.max(1, Math.min(600, Math.round(s.plannedMinutes))),
        focused_seconds: Math.max(0, Math.round(s.focusedSeconds)),
        slips: Math.max(0, Math.round(s.slips)),
        longest_streak_seconds: Math.max(0, Math.round(s.longestStreakSeconds)),
        completed: !!s.completed,
        started_at: s.startedAt,
      },
    });
    return !!r;
  }
);
ipcMain.handle("milo:memories", () => memories());
ipcMain.handle("milo:remember", async (_e, fact: string) => {
  await remember(String(fact ?? ""));
  bb("memory", "saved", { chars: String(fact ?? "").length });
  return true;
});
ipcMain.handle("milo:forget-all", async () => {
  await forgetAll();
  return true;
});
// Errors from Milo's window, so they reach crash reports too.
ipcMain.on("milo:renderer-error", (_e, err: { name?: string; message?: string; stack?: string }) => {
  const e = new Error(err?.message || "renderer error");
  e.name = err?.name || "Error";
  e.stack = err?.stack || e.stack;
  captureError(e, "renderer", { process: "renderer" });
  bb("renderer", "error", { name: e.name, message: e.message.slice(0, 300) }); // in the black box too, so tests and the log doctor see it
});
ipcMain.handle("milo:copy", async (_e, text: string) => (await clipboard.writeText(text), true)); // (the button says Copied on this answer, and not when the write fails)
ipcMain.on("milo:set-character", (_e, desc: string) => setCharacter(desc));
setNewHome(() => withEnv(prefs()).newHome === true); // (he is told what is in Aevos only when they have it)
ipcMain.on("milo:set-name", (_e, name: string) => setUserName(name));
ipcMain.on("milo:quit", () => app.quit());
// Is the mic open right now (hands-free, push-to-talk or a lecture)? Shown in the menu bar menu.
const MIC_KEY = "CommandOrControl+Shift+0";
let micLive = false;
let onMicLive = () => {};
ipcMain.on("milo:mic-live", (_e, on: boolean) => {
  if (micLive === !!on) return;
  micLive = !!on;
  bb("ears", "mic_live", { on: micLive });
  onMicLive();
});

// ---------- app lifecycle -----------------------------------------------------

/** Where the Chrome extension lives. Installed app: a writable copy in Milo's own folder (the app bundle is read-only). */
function extensionFolder() {
  if (!app.isPackaged) return path.join(app.getAppPath(), "extension");
  const src = path.join(process.resourcesPath, "extension");
  const dst = path.join(app.getPath("userData"), "Chrome Extension");
  try {
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) if (f !== "config.json") fs.copyFileSync(path.join(src, f), path.join(dst, f));
  } catch (e) {
    bb("bridge", "extension_copy_failed", { error: (e as Error).message });
  }
  return dst;
}
ipcMain.handle("milo:extension-folder", () => extensionFolder());

// Web pages shown in the research panel get no access to Milo's internals; links open in Chrome.
app.on("web-contents-created", (_e, contents) => {
  contents.on("will-attach-webview", (_ev, prefs) => {
    delete (prefs as { preload?: string }).preload;
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
  });
  if (contents.getType() === "webview") {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) openUrl(url);
      return { action: "deny" };
    });
  }
});

// He opened Milo again (Finder, Spotlight, the Dock): show him Aevos. (Not for the opening that starts Milo.)
const startedAtLogin = () => process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin === true;
let upSince = 0;
const openedAgain = () => void (upSince && Date.now() - upSince > 3000 && openHome(isDev));
app.on("activate", openedAgain);
app.on("second-instance", openedAgain);
// Every session but Milo's own (the web pages he shows) gets nothing: set before a page can ask.
app.on("session-created", (ses) => denyAll(ses));

app.whenReady().then(() => {
  sweepWakeTemp(); // a wake check cut off by a crash or a forced quit leaves no audio behind
  if (!app.hasSingleInstanceLock()) return; // a second copy on its way out: the port, the connection files and the windows are the first one's
  if (!settled) {
    // One student's things could not be put away (or another's brought back). Nobody works here until they are: what was made
    // now would be filed as someone else's. Only a click starts him again.
    const again = dialog.showMessageBoxSync({ type: "warning", message: "Milo isn't finished switching accounts", detail: "Some files on this Mac couldn't be moved yet. Nothing is lost. The disk may be full: free up some space, then try again.", buttons: ["Try again", "Quit"], defaultId: 0, cancelId: 1 });
    if (again === 0) app.relaunch();
    return void exitSafely(0);
  }
  saveDir(app.getPath("userData"));
  watchBack();
  // the numbers that say if Milo works: a day used, and AI spend so far today (every 3 hours)
  metrics.active();
  setInterval(() => {
    metrics.active();
    track("cost_snapshot", { usd_today: Math.round(spentToday() * 1000) / 1000 });
  }, 3 * 3600e3);
  startBridge(extensionFolder());
  // one signed-in answer for every window: when D2L comes back, Home and the frog update by themselves
  onExtensionConnected(() => recheckOnConnect());
  onD2lState((s) => {
    if (s === "signin") (forgetClassContext(), drafts.clear()); // signed out of school: start clean (shared Macs)
    const v = { ok: s === "ok" };
    toOverlay("milo:d2l-state", v);
    toHome("milo:d2l-state", v);
  });
  if (!smokeOn()) registerNativeHost(binaryPath()); // so the Chrome Web Store version of the extension can find Milo
  if (process.platform === "darwin") app.dock?.hide();
  if (!smokeOn() && !devTest()) firstRunDefaults(); // (a smoke test must not add itself to the Mac's login items)
  // Let Milo's windows use the microphone, and the live picture of the screen for a lesson's box.
  onlyMilo(session.defaultSession, () => [overlay?.webContents, homeWin()?.webContents]);
  denyAll(session.fromPartition("persist:milo-research")); // (the research panel and D2L)
  createOverlay();
  followScreen(screen, () => overlay);
  upSince = Date.now();
  // The student opened the app: it opens to Home. The Mac started it at login: it stays quiet until they come.
  if (withEnv(prefs()).newHome && (!smokeOn() || process.env.MILO_HOME === "1") && !selfTestOn() && !jobBenchOn() && !startedAtLogin()) openHome(isDev);
  setClassClock(() => Date.now() + (clockAhead() ?? 0));
  if (overlay) startSync(overlay, homeWin); // class folders, classes, game plans, chats and homework follow you to any Mac you sign in on
  startPhone(isDev); // work sent from the student's iPhone
  keepSignedIn(); // D2L / school login survives restarts
  if (overlay) startUpdates(overlay); // every fix reaches students on its own (installed app only)
  void refreshGoogleConfig().catch(() => false); // is Google sign-in available from Milo's server?
  // `npm run test:milo`: drive Milo through his self-test, write the report, quit. (Sound muted so it runs quietly.)
  if (selfTestOn() && overlay) {
    const win = overlay;
    win.webContents.setAudioMuted(true);
    win.webContents.once("did-finish-load", () => void runSelfTest(win).finally(quitAfterTest));
  }
  // `npm run test:jobs`: the long-task bench (fake site, real jobs, scored).
  if (jobBenchOn() && overlay) {
    const win = overlay;
    win.webContents.setAudioMuted(true);
    win.webContents.once("did-finish-load", () =>
      void runJobBench({ start: jobs.start, resume: jobs.resume, stop: jobs.stop, connected: bridgeConnected }).finally(quitAfterBench)
    );
  }
  // Ready for an emailed sign-in link even if Milo restarted after sending it.
  void startCallbackServer();
  // a quiet account from the first launch, so Milo talks in his real voice right away. Then: big jobs a crash or a quit left open
  void ensureAccount().then(() => endOldJobs());
  // Pick up where we left off: account, memories.
  const uid = userId();
  if (uid) identify(uid);
  void syncMemories();

  // Open Milo's chat from anywhere.
  globalShortcut.register("CommandOrControl+Shift+B", () => overlay?.webContents.send("milo:flag"));
  globalShortcut.register("CommandOrControl+Shift+M", () => {
    overlay?.webContents.send("milo:summon");
    overlay?.focus();
  });
  // Talk to Milo from anywhere.
  globalShortcut.register("CommandOrControl+Shift+H", () => void openHome(isDev));
  // Pick an area (like the Mac's ⌘⇧3/4/5 screenshot keys): drag a box over what you need help with.
  globalShortcut.register("CommandOrControl+Shift+2", () => {
    overlay?.webContents.send("milo:pick-area");
    overlay?.focus(); // (so Escape and Return reach the box)
  });
  globalShortcut.register("CommandOrControl+Shift+Space", () => {
    if (isPaused()) return void openHome(isDev);
    overlay?.webContents.send("milo:talk");
  });
  // Mic off / on from anywhere (push-to-mute): stops listening at once, even mid-sentence.
  globalShortcut.register(MIC_KEY, () => overlay?.webContents.send("milo:mic-toggle"));
  // Cmd+Q quits Milo whenever one of his windows is in front (he has no Dock icon, so this menu is never shown).
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" },
    // (Aevos only: closing the see-through window would take Milo off the screen)
    { label: "Window", submenu: [{ label: "Close Window", accelerator: "CommandOrControl+W", click: () => void (homeWin()?.isFocused() && homeWin()!.close()) }] },
  ]));
  // The magic button: Milo looks at your screen and teaches whatever you're stuck on.
  globalShortcut.register("CommandOrControl+Shift+Y", () => {
    overlay?.webContents.send("milo:teach-screen");
  });
  // Hidden unlock for the new Milo look (Jake only; students never see the switch until it's on). Saved like the
  // settings row, so it persists and every window switches live. Unregistered with the rest on quit.
  globalShortcut.register(NEW_LOOK_KEY, () => {
    const t = newLookToggle(prefs());
    applyPrefs(t.patch);
    notice({ title: "Milo", body: t.line });
  });

  // The frog in the menu bar: show/hide, keys, logs, start at login, updates, quit.
  const notify = (body: string) => void (body && notice({ title: "Milo", body }));
  const tray = createTray({
    overlay: () => overlay,
    talk: () => overlay?.webContents.send("milo:talk"),
    home: () => void openHome(isDev),
    feedback: () => {
      overlay?.showInactive();
      overlay?.webContents.send("milo:open-feedback");
    },
    activity: () => {
      overlay?.showInactive();
      overlay?.webContents.send("milo:open-activity");
    },
    say: notify,
    micLive: () => micLive,
    micToggle: () => overlay?.webContents.send("milo:mic-toggle"),
    checkUpdates: () => checkForUpdate(true).then(notify),
    updateReady,
    installUpdate,
  });
  startUpdater(() => tray.refresh());
  onMicLive = () => tray.refresh();
});

// Quitting always works, within ~3 seconds, whatever is running (listening, a lecture, a stream that hangs).
// The on-device voice's native session must be freed before Milo exits, or onnxruntime aborts the process at
// exit (a crash report). So the first quit is held while the voice is freed, the mic is closed (a lecture saves
// its last piece) and the speech stream is cut, side by side, each capped (src/main/quit.ts); then Milo quits for
// real. If anything still hangs, the deadline force-exits. Always runs, so the Mac smoke test's Quit flows cover it.
let shutdownAck: (() => void) | null = null;
ipcMain.on("milo:shutdown-done", () => shutdownAck?.());
/** Ask the window to close the mic and save a lecture's last piece; resolves when it says it's done. */
const stopEarsForQuit = () =>
  new Promise<void>((resolve) => {
    if (!overlay || overlay.isDestroyed()) return resolve();
    shutdownAck = resolve;
    overlay.webContents.send("milo:shutdown");
  });
const quitter = new Quitter({
  proceed: () => setImmediate(() => app.quit()),
  // last resort: nothing left that can hold Milo open
  force: () => {
    try {
      globalShortcut.unregisterAll();
      stopNative();
      closeFlux(true);
    } finally {
      void exitSafely(0, 0);
    }
  },
  log: (ev, d) => bb("main", ev, d),
  watchdog: (ms) => startQuitWatchdog(process.pid, ms),
});
// (stopBridge: the files with the port and the secret go at once, on every quit, a restart and an update too)
app.on("before-quit", (e) => {
  const hold = quitter.request([
    ["voice", () => closeLocalVoice()],
    ["wake", () => wakeEngine.close()],
    ["ears", stopEarsForQuit],
    ["stream", () => closeFlux(true)],
    ["focus", () => stopFocus()],
    ["screens", () => (quitJobs(), saveScreens())],
    ["bridge", stopBridge],
  ]);
  if (hold) e.preventDefault();
});
app.on("will-quit", () => {
  bb("main", "quit_will_quit", {});
  quitter.willQuit();
  session.defaultSession.flushStorageData(); // (chats and plans in the windows' storage: on disk even if the shutdown below is cut off)
  globalShortcut.unregisterAll();
  stopFocus();
  stopNative();
  if (process.platform === "darwin") dropGraphics(() => app.getAppMetrics()); // (last: the windows come down next, and would wait for it)
});
app.on("window-all-closed", () => app.quit());
