// Slice B0 privacy pins. Free: no network, no paid AI, no Electron.
//
// These pin what is true on main TODAY, so the later slices (B1 to B6) can show they changed none of it. Every test
// here must be green on main before any of the registry work, and green at every step after.
//
//   P1  the no-name gates: what Milo says and where (App.tsx call sites, lessonDecider.ts constants)
//   P2  the harmless table: which router answers may run on their own (listenFlow.ts, REAL logic, not source text)
//   P3  the "Got it" card-skip list in App.tsx
//   P5  src/renderer/runTool.ts must be a pure seam (asserted only when the file exists; B1 creates it)
//   P7  no new IPC: every channel registered in src/main
//
// (P4, the import fence, lives in tests/toolRegistryDrift.test.ts check 18. P6, the room-line test, moves to B1.)
//
// Team rule: behavior tests are preferred. P2 and P5's scan are behavior or pure-function tests. P1, P3 and P7 are SMALL
// source-text drift guards on purpose: the gates are closures inside the 8,000-line App.tsx, which a test cannot call
// without the large harness of tests/continuePrivacy.test.ts, and "no new channel" is a fact about source text. Each
// one prints what changed, and what to do about it.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { changesSomething, knownHarmless, autoGoMs, AUTO_GO_MS, AUTO_GO_CHANGE_MS } from "../src/renderer/listenFlow";
import { localRoute } from "../src/renderer/localRoute";
import { fastDecide } from "../src/renderer/decide";
import { DO_NEEDS_NAME, ANSWER_NEEDS_NAME } from "../src/main/lessonDecider";
import { TOOLS } from "../src/main/toolRegistry";

const ROOT = resolve(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const rel = (full: string) => full.slice(ROOT.length + 1).split("\\").join("/");

/** The RouteKind values in src/main/brain.ts (the router's whole vocabulary). */
function routeKinds(): string[] {
  const text = read("src/main/brain.ts");
  const from = text.indexOf("export type RouteKind =");
  if (from < 0) throw new Error("brain.ts: `export type RouteKind =` not found");
  const rest = text.slice(from + "export type RouteKind =".length);
  return [...rest.slice(0, rest.indexOf(";")).matchAll(/"([A-Za-z0-9_]+)"/g)].map((m) => m[1]);
}

// ======================================================================================================================
// P2. HARMLESS table (behavior): all 28 router kinds through the real changesSomething.
// ======================================================================================================================
// "harmless" = the "Got it" card may run it after one short beat. Anything else waits the long pause (a chance to say
// "cancel"). Written out from listenFlow.ts HARMLESS_KINDS today. Text with no change words, so only the kind decides.
const NEUTRAL = "hello there";
const HARMLESS_TODAY: Record<string, boolean> = {
  chat: true,
  look: true, // (look in "do" mode fills answers: tested below)
  task: false,
  research: true,
  move: true,
  close: false,
  open_result: true,
  screen_question: true,
  kit: false,
  in_app: false,
  kit_menu: true,
  hold: false,
  drop: false,
  sweep: false,
  build: false,
  quiz: true,
  brief: true,
  watch: false,
  checkwork: true,
  lockin: false,
  ask: true,
  edit_paper: false,
  cite: false,
  discussion: false,
  reading: true,
  undo: false,
  classes: true,
  lesson: true, // (no lesson_action given; only do_it changes something: tested below)
};
// among the tool routes in the registry, the only ones that may ever be harmless
const TOOL_ROUTES_MAY_BE_HARMLESS = ["research", "brief", "checkwork"];

describe("P2: which router answers may run without a long pause (real listenFlow logic)", () => {
  it("the table covers exactly the router's 28 kinds, so a new kind must be added here on purpose", () => {
    expect(Object.keys(HARMLESS_TODAY).sort()).toEqual([...routeKinds()].sort());
    expect(routeKinds().length).toBe(28);
  });

  it("every kind answers as the table says (changesSomething on a neutral line)", () => {
    const wrong: string[] = [];
    for (const [kind, harmless] of Object.entries(HARMLESS_TODAY)) {
      const changes = changesSomething(NEUTRAL, { kind });
      if (changes === harmless) wrong.push(`${kind}: table says harmless=${harmless}, listenFlow says changesSomething=${changes}`);
    }
    expect(wrong, wrong.join("\n")).toEqual([]);
  });

  it("among the tool routes only research, brief and checkwork may be harmless; kit and in_app never are", () => {
    const toolKinds = [...new Set(TOOLS.flatMap((t) => t.milo.routes.map((r) => r.kind)))];
    // (in_app joins the registry in B0; the pin holds before and after, so this only requires the older four and bans others)
    for (const k of ["brief", "checkwork", "kit", "research"]) expect(toolKinds, `tool route ${k}`).toContain(k);
    for (const k of toolKinds) expect(["brief", "checkwork", "in_app", "kit", "research"], `unexpected tool route ${k}`).toContain(k);
    for (const kind of toolKinds) {
      const harmless = !changesSomething(NEUTRAL, { kind });
      expect(harmless, `tool route ${kind}`).toBe(TOOL_ROUTES_MAY_BE_HARMLESS.includes(kind));
    }
    for (const kind of ["kit", "in_app"]) {
      for (const text of [NEUTRAL, "the study kit", "show my planner"]) {
        expect(changesSomething(text, { kind, app: "study" } as never), `${kind} / ${text}`).toBe(true);
        expect(knownHarmless(text, { kind }), `${kind} / ${text} knownHarmless`).toBe(false);
        expect(autoGoMs(text, { kind }), `${kind} / ${text} wait`).toBe(AUTO_GO_CHANGE_MS);
      }
    }
    // the harmless ones get the short beat, a failed router answer never does
    for (const kind of TOOL_ROUTES_MAY_BE_HARMLESS) {
      expect(autoGoMs(NEUTRAL, { kind }), kind).toBe(AUTO_GO_MS);
      expect(autoGoMs(NEUTRAL, { kind, failed: true }), `${kind} failed`).toBe(AUTO_GO_CHANGE_MS);
    }
  });

  it("words that change something win over any kind, and look in do mode is never harmless", () => {
    // (kind "lesson" is read first and never by its words: a question inside the open lesson changes nothing)
    for (const kind of Object.keys(HARMLESS_TODAY).filter((k) => k !== "lesson")) expect(changesSomething("submit it", { kind }), `${kind} / submit it`).toBe(true);
    expect(changesSomething("what is due", { kind: "brief" })).toBe(false);
    expect(changesSomething(NEUTRAL, { kind: "look", mode: "teach" })).toBe(false);
    expect(changesSomething(NEUTRAL, { kind: "look", mode: "do" })).toBe(true);
    expect(changesSomething(NEUTRAL, { kind: "lesson", lesson_action: "next" })).toBe(false);
    expect(changesSomething(NEUTRAL, { kind: "lesson", lesson_action: "do_it" })).toBe(true);
    // no router answer yet: the words alone can only say yes, never no
    expect(knownHarmless(NEUTRAL, null)).toBe(false);
    expect(knownHarmless(NEUTRAL, undefined)).toBe(false);
  });
});

// ======================================================================================================================
// P1. No-name gate snapshot (source-text drift guard, small).
// ======================================================================================================================
// What Milo says when a line is not surely the student's, and every place in App.tsx that says it. B1 to B6 must not
// add, remove or reword one. (A run of the whole gate is tests/listenTrust.test.ts and tests/continuePrivacy.test.ts.)
const GATE_LINES_TODAY = [
  "import { afterCheck, afterQuestion, answerWait, BARGE_HINT, decideLesson, decideOnMac, DO_NEEDS_NAME, finishEvent, isDoIt, isResume, isStop, isThinkingTalk, MISSED, NO_OFFER, NO_SKIPS, NO_TURN, NO_WAIT, NOTHING_TO_RESUME, onlySkips, otherProblem, resumeSpot, skipChain, turnPending, walkOffer, walkReply, yesNoCheck, yourTurn, type AnswerWait, type LessonDo, type SkipChain, type TurnState, type WaitEvent, type WalkOffer } from \"../main/lessonDecider\";",
  "const SWEEP_NEEDS_NAME = \"To have me do the whole sheet, say “Milo” first, or type it.\";",
  // Dec 21 part B round 2: the offer's refusal uses DO_NEEDS_PRESS (not a gate line); the earlier added line is gone.
  "if (steps.some((st) => st.kind === \"sweep\") && !sure) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sureTurn) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));",
  "if (rt.kind === \"look\" && doLookNoName(rt.mode ?? lessonModeRef.current)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sureTurn) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (doLookNoName(intent.mode ?? lessonModeRef.current)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (doLookNoName(intent.mode)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (doLookNoName(intent.mode)) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sureTurn) return void say(DO_NEEDS_NAME).then(() => setBubble(null));",
  "if (!sure) return cant(`${DO_NEEDS_NAME} Or say keep going.`);",
  "if (!sureLine) return void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));",
  "void say(SWEEP_NEEDS_NAME).then(() => setBubble(null));",
];
describe("P1: the no-name gates are unchanged (drift guard)", () => {
  it("the gate sentences are word for word", () => {
    // (Dec 21 part A round 2, R2-3, deliberate: DO_NEEDS_NAME is reached by the reopened-mic gate, where "Milo" never makes a
    // line sure, so it says press or tap only, in the same words as DO_NEEDS_PRESS. The old pin was the text with "Milo, do it".)
    expect(DO_NEEDS_NAME).toBe("To have me do it, tap Do it for me, or press the mic and say do it for me.");
    expect(ANSWER_NEEDS_NAME).toBe("If that's your answer, say Milo, then your answer.");
    expect(read("src/renderer/App.tsx")).toContain('const SWEEP_NEEDS_NAME = "To have me do the whole sheet, say \u201cMilo\u201d first, or type it.";');
  });

  it("every App.tsx line that uses DO_NEEDS_NAME or SWEEP_NEEDS_NAME is the same as today, in the same order", () => {
    const lines = read("src/renderer/App.tsx")
      .split("\n")
      .filter((l) => l.includes("DO_NEEDS_NAME") || l.includes("SWEEP_NEEDS_NAME"))
      .map((l) => l.trim());
    expect(lines, "A gate line changed. If this is on purpose, a reviewer who attacks the gates must sign it off. Update GATE_LINES_TODAY in tests/sliceBPrivacy.test.ts only then.").toEqual(GATE_LINES_TODAY);
    expect(lines.filter((l) => l.includes("DO_NEEDS_NAME")).length).toBe(9);
    expect(lines.filter((l) => l.includes("SWEEP_NEEDS_NAME")).length).toBe(6);
  });

  it("sureTurn is still decided in one place, from the typed flag or the trusted turn", () => {
    const app = read("src/renderer/App.tsx");
    expect(app.split("\n").filter((l) => l.trim().startsWith("const sureTurn =")).map((l) => l.trim())).toEqual(["const sureTurn = sure ?? (!spoken || turnTrusted.current);"]);
  });
});

// ======================================================================================================================
// P3. The "Got it" card-skip list (drift guard + behavior).
// ======================================================================================================================
describe("P3: what skips the Got it card is unchanged, and the registry never feeds it", () => {
  it("the skip condition in App.tsx is exactly today's", () => {
    const app = read("src/renderer/App.tsx");
    const cond = app.split("\n").filter((l) => l.trim().startsWith("if (!goAhead && ((answerUntil.current")).map((l) => l.trim());
    expect(cond, "The card-skip list changed. Only a reviewer who attacks the gates may sign this off.").toEqual([
      'if (!goAhead && ((answerUntil.current && Date.now() < answerUntil.current && parseAnswer(cleaned)) || (sure && ["kit_menu", "open_kit", "hold", "flag"].includes(sure.do)) || parseHomework(cleaned) || planWords || parseRadar(cleaned, !!radarViewRef.current) || !!loc?.skipCard)) {',
    ]);
  });

  it("the lines that skip it by name still do: open study and open planner are open_kit, what's due is a brief card skip", () => {
    const state = { kitOpen: null, researchOpen: false, toolOpen: false, lessonOpen: false, hasLastAnswer: false };
    expect(fastDecide("open study", state)).toEqual({ do: "open_kit", app: "study" });
    expect(fastDecide("open planner", state)).toEqual({ do: "open_kit", app: "planner" });
    const due = localRoute("what's due");
    expect(due?.kind, "what's due").toBe("brief");
    expect(due?.skipCard, "what's due skips the card").toBe(true);
  });

  it("no tool route skips the card from the local router: only moves, looks and what's due may", () => {
    const skippers = ["move to the top left", "teach me this problem", "what's due", "handle this"].map((t) => localRoute(t)).filter((r) => r?.skipCard).map((r) => r!.kind);
    expect(new Set(skippers)).toEqual(new Set(["move", "look", "brief"]));
  });
});

// ======================================================================================================================
// P5. runTool.ts is a pure seam (asserted only when the file exists).
// ======================================================================================================================
// B1 creates src/renderer/runTool.ts. Until then there is nothing to check, and this passes. The moment the file exists
// it must be pure: it may import only the registry, and reach nothing outside (no window, no storage, no network, no
// electron, no timers, no process). Same words as check 17 for the registry itself.
const RUNTOOL = "src/renderer/runTool.ts";
function runToolProblems(text: string): string[] {
  const problems: string[] = [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\"'`\w])\/\/[^\n]*/gm, "$1");
  for (const m of code.matchAll(/^\s*import\b[^;]*?from\s*["']([^"']+)["']/gm)) {
    if (!/^\.\.\/main\/toolRegistry$/.test(m[1])) problems.push(`runTool.ts imports ${m[1]}. It may import only ../main/toolRegistry.`);
  }
  if (/^\s*import\s+["']/m.test(code)) problems.push("runTool.ts has a bare side-effect import.");
  if (/\bimport\s*\(/.test(code)) problems.push("runTool.ts has a dynamic import( ).");
  if (/\brequire\s*\(/.test(code)) problems.push("runTool.ts uses require(.");
  for (const bad of ["electron", "window.", "document.", "localStorage", "sessionStorage", "indexedDB", "fetch(", "XMLHttpRequest", "WebSocket", "process.", "setTimeout(", "setInterval(", "Date.now(", "Math.random(", "ipcRenderer"]) {
    if (code.includes(bad)) problems.push(`runTool.ts contains \`${bad}\`. It must be pure.`);
  }
  return problems;
}
describe("P5: runTool.ts is pure, if it exists", () => {
  it("if src/renderer/runTool.ts exists then it is pure", () => {
    const problems = existsSync(join(ROOT, RUNTOOL)) ? runToolProblems(read(RUNTOOL)) : [];
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("the purity scan itself catches what it should and lets a clean seam through", () => {
    const clean = [
      'import { toolById, type ToolEntry } from "../main/toolRegistry";',
      "// window.milo is never touched here",
      "export function runTool(host: Record<string, () => void>, id: string) { return host[id] ? (host[id](), true) : false; }",
    ].join("\n");
    expect(runToolProblems(clean)).toEqual([]);
    expect(runToolProblems('import { x } from "./App";')[0]).toMatch(/imports \.\/App/);
    expect(runToolProblems('import { x } from "electron";')[0]).toMatch(/imports electron/);
    expect(runToolProblems("const w = window.milo.route(1);").some((p) => p.includes("window."))).toBe(true);
    expect(runToolProblems("const t = Date.now();").some((p) => p.includes("Date.now("))).toBe(true);
    expect(runToolProblems("fetch(u);").some((p) => p.includes("fetch("))).toBe(true);
    expect(runToolProblems('const m = await import("x");').some((p) => /dynamic import/.test(p))).toBe(true);
    expect(runToolProblems('import "./side";').some((p) => /side-effect/.test(p))).toBe(true);
    expect(runToolProblems("localStorage.setItem('a','b');").some((p) => p.includes("localStorage"))).toBe(true);
  });
});

// ======================================================================================================================
// P7. No new IPC channel (drift guard).
// ======================================================================================================================
// Every channel registered in src/main today (ipcMain.handle / ipcMain.on, and kitipc.ts's own handle(...) wrapper).
// B1 to B6 add behavior to the renderer only: this list must not change. A real new channel is a decision for Jake,
// not a side effect of slice B.
const CHANNELS_TODAY = [
  "kit:check",
  "kit:class-active",
  "kit:class-for",
  "kit:classes",
  "kit:classes-parse",
  "kit:classes-save",
  "kit:copy",
  "kit:copy-image",
  "kit:file-check",
  "kit:guide",
  "kit:guide-docs",
  "kit:has-images",
  "kit:hold",
  "kit:image",
  "kit:mark",
  "kit:mastery",
  "kit:note-delete",
  "kit:note-export",
  "kit:note-make",
  "kit:note-save",
  "kit:notes",
  "kit:notes-ask",
  "kit:open-csv",
  "kit:plan",
  "kit:plan-ics",
  "kit:pocket",
  "kit:pocket-copy",
  "kit:pocket-remove",
  "kit:save-image",
  "kit:sketch",
  "kit:study",
  // added for the study kit (S2, S3 and S4), waiting for Jake's OK
  "kit:study-file-add",
  "kit:study-file-remove",
  "kit:study-files",
  "kit:study-files-set",
  "kit:study-index",
  "kit:study-lesson",
  "kit:study-lesson-resume",
  "kit:study-map",
  "kit:study-map-refresh",
  "kit:study-map-say",
  "kit:study-piece",
  "kit:study-ready",
  "kit:study-score",
  "kit:study-today",
  "kit:study-today-start",
  "kit:table",
  "kit:table-ops",
  "kit:task-class",
  "kit:weak",
  "lib:counts",
  "lib:delete",
  "lib:list",
  "lib:move",
  "lib:save",
  "milo:account",
  "milo:account-ensure",
  "milo:account-send",
  "milo:account-signout",
  "milo:account-verify",
  "milo:activity-clear",
  "milo:activity-list",
  "milo:activity-say",
  "milo:activity-undo",
  "milo:activity-undo-last",
  "milo:area-set",
  "milo:ask",
  "milo:ask-abort",
  "milo:ask-stream",
  "milo:ask-used",
  "milo:assignment-discard",
  "milo:assignment-open",
  "milo:assignment-pending",
  "milo:assignment-resume",
  "milo:assignment-route",
  "milo:assignment-solve",
  "milo:assignment-write",
  "milo:bridge-status",
  "milo:brief",
  "milo:build",
  "milo:build-stop",
  "milo:check",
  "milo:checkup",
  "milo:checkup-fix",
  "milo:chrome-d2l-state",
  "milo:cite-page",
  "milo:classes-ask",
  "milo:classes-sync",
  "milo:clips-delete",
  "milo:clips-info",
  "milo:context-set",
  "milo:convo-note",
  "milo:convo-resolve",
  "milo:copy",
  "milo:d2l-check",
  "milo:d2l-courses",
  "milo:d2l-due",
  "milo:d2l-feed-url",
  "milo:d2l-open-chrome",
  "milo:d2l-open-class",
  "milo:d2l-subscribe-url",
  "milo:discussion-close",
  "milo:discussion-draft",
  "milo:discussion-guard",
  "milo:discussion-post",
  "milo:echo",
  "milo:exam",
  "milo:extension-folder",
  "milo:feed-connect",
  "milo:feed-fetch",
  "milo:feed-source",
  "milo:feedback",
  "milo:final-weight",
  "milo:flux-audio",
  "milo:flux-available",
  "milo:flux-close",
  "milo:flux-force",
  "milo:flux-open",
  "milo:focus-allow",
  "milo:focus-back",
  "milo:focus-save",
  "milo:focus-start",
  "milo:focus-stop",
  "milo:forecast",
  "milo:forget-all",
  "milo:frog-rect",
  "milo:gameplan",
  "milo:google-calendar",
  "milo:google-connect",
  "milo:google-disconnect",
  "milo:google-doc",
  "milo:google-draft",
  "milo:google-event-add",
  "milo:google-event-parse",
  "milo:google-mail",
  "milo:google-send",
  "milo:google-status",
  "milo:grade-now",
  "milo:grade-score",
  "milo:hands-access",
  "milo:home-action",
  "milo:home-grades",
  "milo:home-route",
  "milo:home-talk",
  "milo:job-is",
  "milo:job-last",
  "milo:job-resume",
  "milo:job-start",
  "milo:job-stop",
  "milo:lecture-allow",
  "milo:lecture-chunk",
  "milo:lecture-discard",
  "milo:lecture-file",
  "milo:lecture-now",
  "milo:lecture-start",
  "milo:lecture-stop",
  "milo:log",
  "milo:log-flag",
  "milo:log-quiet",
  "milo:look",
  "milo:look-forget",
  "milo:look-prepare",
  "milo:look-prepare-drop",
  "milo:mac-say",
  "milo:memories",
  "milo:mic-access",
  "milo:mic-live",
  "milo:open-dropped",
  "milo:open-home",
  "milo:open-logs",
  "milo:open-url",
  "milo:paper",
  "milo:paper-apply",
  "milo:paper-cite",
  "milo:paper-edit",
  "milo:paper-edit-file",
  "milo:paper-edit-text",
  "milo:paper-export",
  "milo:paper-preview",
  "milo:paper-stop",
  "milo:paper-undo",
  "milo:part-do",
  "milo:pause-get",
  "milo:pause-set",
  "milo:perm-ask",
  "milo:perms",
  "milo:practice",
  "milo:precapture",
  "milo:preflight",
  "milo:prefs-get",
  "milo:prefs-set",
  "milo:profile-get",
  "milo:profile-set",
  "milo:quit",
  "milo:quiz",
  "milo:quiz-prep",
  "milo:read-this",
  "milo:refine",
  "milo:region-check",
  "milo:region-clear",
  "milo:region-relocate",
  "milo:region-set",
  "milo:relaunch",
  "milo:remember",
  "milo:renderer-error",
  "milo:research",
  "milo:research-stop",
  "milo:route",
  "milo:rules-check",
  "milo:rules-get",
  "milo:rules-level",
  "milo:rules-set",
  "milo:save-clip",
  "milo:screen-ask",
  "milo:scroll-page",
  "milo:scroll-top",
  "milo:set-character",
  "milo:set-clickable",
  "milo:set-name",
  "milo:shutdown-done",
  "milo:startup-check",
  "milo:stt",
  "milo:study-section",
  "milo:study-stop",
  "milo:suggest",
  "milo:sweep-drop",
  "milo:sweep-fill",
  "milo:sweep-plan",
  "milo:sweep-read",
  "milo:sweep-step",
  "milo:syllabus",
  "milo:syllabus-pick",
  "milo:sync-exchange",
  "milo:task",
  "milo:task-stop",
  "milo:tts",
  "milo:update-install",
  "milo:usage",
  "milo:wake-check",
  "milo:wake-feed",
  "milo:wake-prepare",
  "milo:wake-reset",
  "milo:watch-check",
  "milo:watch-reset",
  "milo:week-apply",
  "milo:week-busy",
  "milo:wrong-consent",
  "milo:wrong-delete",
  "milo:wrong-list",
  "milo:wrong-send",
];
function registeredChannels(): string[] {
  const set = new Set<string>();
  for (const f of walk(join(ROOT, "src/main")).filter((x) => x.endsWith(".ts"))) {
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(/ipcMain\.(?:handle|on)\(\s*["'`]([^"'`]+)["'`]/g)) set.add(m[1]);
    if (rel(f) === "src/main/kitipc.ts") for (const m of text.matchAll(/^\s*handle\(\s*["'`]([^"'`]+)["'`]/gm)) set.add(m[1]);
  }
  return [...set].sort();
}
describe("P7: no new IPC channel (drift guard)", () => {
  it("the registered channels in src/main are exactly today's list", () => {
    const now = registeredChannels();
    const today = new Set(CHANNELS_TODAY);
    const added = now.filter((c) => !today.has(c));
    const removed = CHANNELS_TODAY.filter((c) => !now.includes(c));
    expect({ added, removed }, "The set of IPC channels changed. Slice B adds none. If this is on purpose, Jake decides, then update CHANNELS_TODAY.").toEqual({ added: [], removed: [] });
    expect(now.length).toBe(CHANNELS_TODAY.length);
  });

  it("the list is sorted and has no duplicates (so a bad edit shows up)", () => {
    expect([...CHANNELS_TODAY]).toEqual([...CHANNELS_TODAY].sort());
    expect(new Set(CHANNELS_TODAY).size).toBe(CHANNELS_TODAY.length);
  });
});

// ======================================================================================================================
// P7b. The three channels of the fast homework run (Dec 23) move the page and send pictures of it to the AI. Only a
// homework run may reach them, and only the student's own sure line starts one (never an untrusted room line).
// ======================================================================================================================
const HOMEWORK_ONLY = ["sweepStep", "sweepRead", "sweepDrop"];
describe("P7b: milo:sweep-step, sweep-read and sweep-drop are reached only from a homework run", () => {
  const app = () => read("src/renderer/App.tsx");
  it("only preload.ts names the channels, and only App.tsx calls them", () => {
    const sources = walk(join(ROOT, "src")).filter((f) => /\.tsx?$/.test(f));
    const naming = sources.filter((f) => /invoke\(\s*"milo:sweep-(step|read|drop)"|send\(\s*"milo:sweep-(step|read|drop)"/.test(readFileSync(f, "utf8"))).map(rel);
    expect(naming).toEqual(["src/main/preload.ts"]);
    const calling = sources.filter((f) => HOMEWORK_ONLY.some((n) => new RegExp(`milo[?]?\\.${n}\\b`).test(readFileSync(f, "utf8")))).map(rel);
    expect(calling).toEqual(["src/renderer/App.tsx"]);
  });
  it("in App.tsx every call is inside the run: from runSweep to the end of closeSweep", () => {
    const text = app(), from = text.indexOf("const runSweep = async"), close = text.indexOf("const closeSweep = ", from), end = text.indexOf("\n  };", close);
    expect(from).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(from);
    const calls = [...text.matchAll(/milo[?]?\.(sweepStep|sweepRead|sweepDrop)\b/g)];
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.filter((c) => c.index! < from || c.index! > end).map((c) => c[0])).toEqual([]);
  });
  it("every place that starts a run asks for the student's name first (SWEEP_NEEDS_NAME)", () => {
    const lines = app().split("\n");
    const starts = lines.flatMap((l, i) => (/\brunSweep\(/.test(l) && !/const runSweep/.test(l) && !/^\s*(\/\/|\*)/.test(l) && !/\(runSweep\)/.test(l) ? [i] : []));
    expect(starts.length, "a new way to start a homework run needs a reviewer who attacks the gates").toBe(5);
    // the fifth (Dec 25), "do problem 16": it asks nothing, it only runs on a sure line; else the look and its own name check
    const named = starts.filter((i) => lines[i].includes("runSweep(false, false, look)"));
    expect(named.map((i) => lines[i].trim())).toEqual([expect.stringMatching(/^if \(mode === "do" && sure && /)]);
    for (const i of starts.filter((i) => !named.includes(i))) expect(lines.slice(Math.max(0, i - 20), i).join("\n"), lines[i].trim()).toContain("SWEEP_NEEDS_NAME");
  });
});

// ======================================================================================================================
// P1b (Dec 21 part A round 2, R2-3): no hint the reopened-mic gate can show says "Milo".
// ======================================================================================================================
// On a mic Milo reopened himself, "Milo" never makes a line sure, so every hint the gate or its handlers can show or
// say tells the student to press or tap. These are the constants those paths reach, read from the source by name.
// Left as they are on purpose (the brief's known list, not reached by the gate): CARD_GO_HOW, WAIT_NEEDS_NAME,
// SWEEP_NEEDS_NAME, and with them CARD_CHANGED, BARGE_HINT and ANSWER_NEEDS_NAME (not reached by the gate either).
describe("P1b: every hint the reopened-mic gate can show is press-only (no \"Milo\")", () => {
  const stringConst = (file: string, name: string): string | null => {
    const m = new RegExp(`(?:^|\\n)(?:export )?const ${name} = ("(?:[^"\\\\]|\\\\.)*")\\s*;`).exec(read(file));
    return m ? (new Function(`return ${m[1]}`)() as string) : null;
  };
  const GATE_HINTS: [string, string][] = [
    ["MISS_HINT", "src/renderer/listenFlow.ts"],
    ["FREE_TEXT_HOW", "src/renderer/App.tsx"],
    ["TASK_YES_HOW", "src/renderer/App.tsx"],
    ["GOOGLE_YES_HOW", "src/renderer/App.tsx"],
    ["CARD_CHANGE_HOW", "src/renderer/App.tsx"],
    ["PICK_HOW", "src/renderer/App.tsx"],
    ["ADDR_HOW", "src/renderer/App.tsx"],
    ["DO_NEEDS_PRESS", "src/renderer/App.tsx"],
    ["OPENING_SURE_DO", "src/main/lessonParts.ts"],
    ["DO_NEEDS_NAME", "src/main/lessonDecider.ts"],
  ];
  it.each(GATE_HINTS)("%s exists and does not say Milo", (name, file) => {
    const v = stringConst(file, name);
    expect(v, `${file}: const ${name} = "..." not found`).not.toBeNull();
    expect(v, `${name} says Milo: ${v}`).not.toMatch(/milo/i);
    expect(v!.length, `${name} is a real sentence`).toBeGreaterThan(10);
  });
  it("every other hint constant that says Milo is on the known list (a new one must be signed off by a reviewer)", () => {
    const KNOWN = new Set(["SWEEP_NEEDS_NAME", "CARD_CHANGED", "WAIT_NEEDS_NAME", "CARD_GO_HOW", "BARGE_HINT", "ANSWER_NEEDS_NAME"]);
    const found: string[] = [];
    for (const file of ["src/renderer/App.tsx", "src/main/lessonDecider.ts", "src/main/lessonParts.ts", "src/renderer/listenFlow.ts"]) {
      for (const m of read(file).matchAll(/(?:^|\n)(?:export )?const ([A-Z][A-Z0-9_]*) = ("(?:[^"\\]|\\.)*")\s*;/g)) {
        if (/milo/i.test(m[2])) found.push(m[1]);
      }
    }
    expect(found.filter((n) => !KNOWN.has(n)), "string constants that tell the student to say Milo and are not on the known list").toEqual([]);
  });
});
