// One shared list of Milo's tools. Pure data and lookups: no imports, no file or network access.
// Slice B0 added data only (steps, doors, more claimed channels, the router classification).
// See VERIFY.md, "Tool registry".

export const WORKSPACES = ["Writing", "Solve", "Study", "Research", "Notes", "Create", "Planner", "All Tools"] as const;
export type Workspace = (typeof WORKSPACES)[number];
export type ToolId = "homework" | "study" | "planner" | "deadlines" | "preflight" | "research";

/** What a step writes OUTSIDE Milo. "none" = nothing leaves Milo. No step ever writes D2L or submits anything. */
export type StepWrites = "none" | "google_doc" | "calendar";
/** What a step needs from the student: "none" = may run on its own, "ask" = the student asked for it (a sure line or a
 *  click), "click" = only from the student's own button. */
export type StepNeeds = "none" | "ask" | "click";
export type ToolStep = Readonly<{ name: string; writes: StepWrites; needs: StepNeeds }>;
/** How a request reaches a tool today: a file and the exact text in it that does it (checked against the code). */
export type ToolDoor = Readonly<{ via: "button" | "fastDecide" | "intent" | "route" | "localRoute" | "parse"; file: string; at: string }>;

/** One main-process entry point: the IPC handler for `channel` calls `fn`, exported from `file`. */
export type MainStep = Readonly<{ channel: string; file: string; fn: string }>;

export type ToolRun = Readonly<{
  /** every IPC channel this tool owns (all must be registered in src/main and called in preload.ts) */
  channels: readonly string[];
  /** channel name prefixes this tool claims: any channel equal to a prefix or starting with prefix + "-" must be in `channels` */
  claims: readonly string[];
  /** the main functions doing the work */
  main: readonly MainStep[];
}>;

export type ToolEntry = Readonly<{
  id: ToolId;
  /** button label */
  title: string;
  /** one line for Milo: what it does. Static text, no student data, no digits (the name "D2L" is allowed), at most 120 characters */
  what: string;
  workspace: Workspace;
  run: ToolRun;
  /** always false: none of these tools submits graded work or posts to D2L */
  submits: false;
  /** About what a tool WRITES or SUBMITS outside Milo, NOT about what is sent to the AI to answer (study and preflight send the screen to the AI). needed=false does NOT mean nothing is written outside Milo: always read `why`. Slice B must not read `needed` alone. */
  studentClick: Readonly<{ needed: boolean; why: string }>;
  /** how Milo reaches it today (all four routing layers) */
  milo: Readonly<{
    intents: readonly string[]; // commands.ts Intent kinds
    routes: readonly Readonly<{ kind: string; app?: string }>[]; // brain.ts RouteKind (and localRoute, same names); app = Kit app
    decide: readonly string[]; // exported functions in src/renderer/decide.ts
  }>;
  /** today's buttons: a file and the exact call text in it ([] = no button yet) */
  buttons: readonly Readonly<{ file: string; calls: string }>[];
  /** the steps of the tool, and what each one writes and needs (data only: nothing reads this yet) */
  steps: readonly ToolStep[];
  /** every place in the renderer that reaches the tool today (data only: nothing reads this yet) */
  doors: readonly ToolDoor[];
}>;

const APP = "src/renderer/App.tsx";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export const TOOLS: readonly ToolEntry[] = deepFreeze([
  {
    id: "homework",
    title: "Homework help",
    what: "Reads an assignment and makes a step by step game plan, or writes the work into a Google Doc. Never turns it in.",
    workspace: "Solve",
    run: {
      channels: ["milo:gameplan", "milo:assignment-open", "milo:assignment-route", "milo:assignment-pending", "milo:assignment-discard", "milo:assignment-resume", "milo:assignment-write", "milo:assignment-solve", "milo:syllabus-pick", "milo:syllabus"],
      claims: ["milo:gameplan", "milo:assignment", "milo:syllabus"],
      main: [
        { channel: "milo:gameplan", file: "src/main/homework.ts", fn: "makeGamePlan" },
        { channel: "milo:assignment-open", file: "src/main/assignmentOpen.ts", fn: "openAssignment" },
        { channel: "milo:assignment-solve", file: "src/main/assignmentWork.ts", fn: "solveToDoc" },
      ],
    },
    submits: false,
    studentClick: { needed: false, why: "Writes only into the student's own Google Doc after they ask for it. The student turns it in." },
    milo: { intents: [], routes: [], decide: ["parseHomework", "parsePlanVoice"] },
    buttons: [{ file: "src/renderer/home/HomeApp.tsx", calls: "M.home.action(" }],
    steps: [
      { name: "open_assignment", writes: "none", needs: "none" },
      { name: "game_plan", writes: "none", needs: "none" },
      { name: "pick_syllabus", writes: "none", needs: "none" },
      { name: "read_syllabus", writes: "none", needs: "none" },
      { name: "write_to_doc", writes: "google_doc", needs: "ask" },
    ],
    doors: [
      { via: "button", file: APP, at: "window.milo.home.onAction(" },
      { via: "parse", file: APP, at: "if (planVoice(text, spoken)) return;" },
      { via: "parse", file: APP, at: "void startHomework(text, spoken, hw);" },
      { via: "parse", file: APP, at: "void resumeHomework(text);" },
    ],
  },
  {
    id: "study",
    title: "Study kit",
    what: "Makes worked examples, practice problems, flashcards and practice tests, and checks answers.",
    workspace: "Study",
    run: {
      channels: ["kit:study", "kit:check", "kit:mark", "kit:mastery", "kit:weak", "milo:study-section", "milo:study-stop", "kit:guide", "kit:guide-docs", "kit:study-files", "kit:study-files-set", "kit:study-index", "kit:study-map", "kit:study-map-refresh", "kit:study-map-say", "kit:study-file-add", "kit:study-file-remove", "kit:study-piece", "kit:study-today", "kit:study-today-start", "kit:study-score", "kit:study-ready", "kit:study-lesson", "kit:study-lesson-resume"],
      claims: ["kit:study", "kit:check", "kit:mark", "kit:mastery", "kit:weak", "milo:study", "kit:guide"],
      main: [
        { channel: "kit:study", file: "src/main/kit.ts", fn: "makeStudySet" },
        { channel: "kit:check", file: "src/main/kit.ts", fn: "checkStudy" },
      ],
    },
    submits: false,
    studentClick: { needed: false, why: "Study sets stay inside Milo. A study guide goes into the student's own Google Docs only when they ask for it or tap Connect Google. Never submits anything." },
    milo: { intents: [], routes: [{ kind: "kit", app: "study" }, { kind: "in_app", app: "study" }], decide: ["fastDecide"] },
    buttons: [{ file: "src/renderer/kit/KitHost.tsx", calls: "window.milo.kit.study(" }],
    steps: [
      { name: "open_study", writes: "none", needs: "none" },
      { name: "index_materials", writes: "none", needs: "none" },
      { name: "build_exam_map", writes: "none", needs: "none" },
      { name: "verify_items", writes: "none", needs: "none" },
      { name: "review_today", writes: "none", needs: "none" },
      { name: "teach_lesson", writes: "none", needs: "none" },
      { name: "make_study_set", writes: "none", needs: "none" },
      { name: "check_answers", writes: "none", needs: "none" },
      { name: "record_progress", writes: "none", needs: "none" },
      { name: "study_section", writes: "none", needs: "none" },
      { name: "build_guide", writes: "google_doc", needs: "ask" },
      { name: "guide_to_docs", writes: "google_doc", needs: "click" },
    ],
    doors: [
      { via: "button", file: APP, at: "onPick={(a) => openKitVia(" },
      { via: "fastDecide", file: APP, at: 'case "open_kit":' },
      { via: "route", file: APP, at: 'case "kit": {' },
      { via: "route", file: APP, at: 'case "in_app": {' },
    ],
  },
  {
    id: "planner",
    title: "Planner",
    what: "Plans study time around what is due. Adds blocks to the calendar only after the student approves.",
    workspace: "Planner",
    run: {
      channels: ["milo:week-busy", "milo:week-apply", "kit:plan", "kit:plan-ics"],
      claims: ["milo:week", "kit:plan"],
      main: [
        { channel: "milo:week-busy", file: "src/main/google.ts", fn: "calendarBusy" },
        { channel: "kit:plan", file: "src/main/kit.ts", fn: "makePlan" },
      ],
    },
    submits: false,
    studentClick: { needed: true, why: "Calendar blocks are added only when the student taps Approve all or Add to Calendar." },
    milo: { intents: ["week"], routes: [{ kind: "kit", app: "planner" }, { kind: "in_app", app: "planner" }], decide: ["fastDecide"] },
    buttons: [
      { file: "src/renderer/home/WeekPanel.tsx", calls: "M.week.apply(" },
      { file: "src/renderer/kit/KitHost.tsx", calls: "window.milo.kit.plan(" },
      { file: "src/renderer/kit/PlannerView.tsx", calls: "window.milo.kit.planToCalendar(" },
    ],
    steps: [
      { name: "read_busy", writes: "none", needs: "none" },
      { name: "make_plan", writes: "none", needs: "none" },
      { name: "add_to_calendar", writes: "calendar", needs: "click" },
      { name: "export_ics", writes: "calendar", needs: "click" },
    ],
    doors: [
      { via: "button", file: APP, at: "onPick={(a) => openKitVia(" },
      { via: "fastDecide", file: APP, at: 'case "open_kit":' },
      { via: "route", file: APP, at: 'case "kit": {' },
      { via: "route", file: APP, at: 'case "in_app": {' },
      { via: "intent", file: APP, at: 'case "week":' },
    ],
  },
  {
    id: "deadlines",
    title: "Deadlines",
    what: "Lists what is due and what is past due, read from D2L.",
    workspace: "Planner",
    run: {
      channels: ["milo:d2l-due", "milo:brief", "milo:d2l-courses"],
      claims: ["milo:d2l-due", "milo:brief", "milo:d2l-courses"],
      main: [
        { channel: "milo:d2l-due", file: "src/main/classData.ts", fn: "dueRead" },
        { channel: "milo:brief", file: "src/main/brain.ts", fn: "readBrief" },
      ],
    },
    submits: false,
    studentClick: { needed: false, why: "Only reads D2L. Sends nothing to D2L." },
    milo: { intents: ["brief"], routes: [{ kind: "brief" }], decide: ["parseRadar"] },
    buttons: [
      { file: "src/renderer/home/HomeApp.tsx", calls: "M.d2lDue(" },
      { file: "src/renderer/Brief.tsx", calls: "window.milo.brief(" },
    ],
    steps: [
      { name: "read_due", writes: "none", needs: "none" },
      { name: "read_brief", writes: "none", needs: "none" },
      { name: "list_courses", writes: "none", needs: "none" },
    ],
    doors: [
      { via: "intent", file: APP, at: 'case "brief":' },
      { via: "route", file: APP, at: 'case "brief":' },
      { via: "parse", file: APP, at: "const rv = parseRadar(text, !!radarViewRef.current);" },
      // localRoute answers "what's due" with skipCard: no "Got it" card (P3 pins the card-skip list)
      { via: "localRoute", file: "src/renderer/localRoute.ts", at: 'kind: "brief", via: "own", skipCard: true' },
    ],
  },
  {
    id: "preflight",
    title: "Preflight",
    what: "Checks the work on screen, and against a rubric if given, before the student submits. Never submits.",
    workspace: "All Tools",
    run: { channels: ["milo:preflight"], claims: ["milo:preflight"], main: [{ channel: "milo:preflight", file: "src/main/brain.ts", fn: "preflightCheck" }] },
    submits: false,
    studentClick: { needed: false, why: "Reads the screen and a rubric the student copied. Never submits or changes the work." },
    milo: { intents: ["checkwork"], routes: [{ kind: "checkwork" }], decide: [] },
    buttons: [],
    steps: [{ name: "check_work", writes: "none", needs: "none" }],
    doors: [
      { via: "intent", file: APP, at: 'case "checkwork":' },
      { via: "route", file: APP, at: 'case "checkwork":' },
    ],
  },
  {
    id: "research",
    title: "Research",
    what: "Looks things up live on the web and answers with sources.",
    workspace: "Research",
    run: { channels: ["milo:research", "milo:research-stop"], claims: ["milo:research"], main: [{ channel: "milo:research", file: "src/main/research.ts", fn: "research" }] },
    submits: false,
    studentClick: { needed: false, why: "Only looks things up. Never posts or sends anything as the student." },
    milo: { intents: ["research"], routes: [{ kind: "research" }], decide: [] },
    buttons: [],
    steps: [
      { name: "look_up", writes: "none", needs: "none" },
      { name: "stop_look_up", writes: "none", needs: "none" },
    ],
    doors: [
      { via: "intent", file: APP, at: 'case "research":' },
      { via: "route", file: APP, at: 'case "research":' },
    ],
  },
] as const satisfies readonly ToolEntry[]);

/** Intent kinds that are not one of the 6 tools. "later" = a tool that will join the registry later. "milo" = Milo's own conversation or control step. */
export const NOT_TOOL_INTENTS: Readonly<Record<string, "later" | "milo">> = deepFreeze({
  look: "later",
  sweep: "later",
  quiz: "later",
  paper: "later",
  edit_paper: "later",
  cite: "later",
  cite_page: "later",
  discussion: "later",
  classes: "later",
  reading: "later",
  build: "later",
  watch: "later",
  d2lclass: "later",
  task: "later",
  chain: "later",
  goto: "milo",
  mode: "milo",
  answer: "milo",
  show: "milo",
  copy: "milo",
  practice: "milo",
  skip: "milo",
  repeat: "milo",
  talk_speed: "milo",
  close: "milo",
  hush: "milo",
  resume: "milo",
  activity: "milo",
  handle: "milo",
  home: "milo",
  undo: "milo",
  feedback: "milo",
  fill: "milo",
  yes: "milo",
  no: "milo",
  chat: "milo",
});

/** Router kinds (brain.ts RouteKind, 28 in all) that are not a tool route. The 5 tool route kinds (kit, in_app, research,
 *  brief, checkwork) are in the entries above. "later" = a tool that will join the registry later. "milo" = Milo's own
 *  conversation or control step. ("lesson" is a step inside a homework lesson that is already open: Milo's own.) */
export const NOT_TOOL_ROUTES: Readonly<Record<string, "later" | "milo">> = deepFreeze({
  lecture: "later",
  make: "milo", // a document, slides, a spreadsheet or code, made and kept in the chat (src/main/maker.ts)
  aevos: "milo", // he goes somewhere in his own window (src/renderer/aevosGo.ts)
  look: "later",
  task: "later",
  sweep: "later",
  build: "later",
  quiz: "later",
  watch: "later",
  edit_paper: "later",
  cite: "later",
  discussion: "later",
  reading: "later",
  classes: "later",
  chat: "milo",
  move: "milo",
  close: "milo",
  open_result: "milo",
  screen_question: "milo",
  kit_menu: "milo",
  hold: "milo",
  drop: "milo",
  lockin: "milo",
  ask: "milo",
  undo: "milo",
  lesson: "milo",
});

/** IPC channels of tools that will join the registry later (exam, quiz, papers). Named so a new channel of theirs is
 *  noticed; no tool owns them yet. */
export const LATER_CHANNELS: Readonly<Record<string, "exam" | "quiz" | "paper">> = deepFreeze({
  "milo:exam": "exam",
  "milo:quiz": "quiz",
  "milo:quiz-prep": "quiz",
  "milo:paper": "paper",
  "milo:paper-apply": "paper",
  "milo:paper-cite": "paper",
  "milo:paper-edit": "paper",
  "milo:paper-edit-file": "paper",
  "milo:paper-edit-text": "paper",
  "milo:paper-export": "paper",
  "milo:paper-preview": "paper",
  "milo:paper-stop": "paper",
  "milo:paper-undo": "paper",
});

// Every lookup in a plain object goes through an own-property check: a kind like "constructor" or "__proto__" must
// never be answered from Object.prototype.
const own = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

/** How an Intent kind that is not a tool is classified, or null (a tool kind, or not a kind at all). */
export function notToolIntent(kind: string): "later" | "milo" | null {
  return own(NOT_TOOL_INTENTS, kind) ? NOT_TOOL_INTENTS[kind] : null;
}

/** How a router kind that is not a tool route is classified, or null. */
export function notToolRoute(kind: string): "later" | "milo" | null {
  return own(NOT_TOOL_ROUTES, kind) ? NOT_TOOL_ROUTES[kind] : null;
}

/** Which later tool (exam, quiz, paper) a channel belongs to, or null. */
export function laterToolOfChannel(channel: string): "exam" | "quiz" | "paper" | null {
  return own(LATER_CHANNELS, channel) ? LATER_CHANNELS[channel] : null;
}

/** Button side: look a tool up by its id. */
export function toolById(id: string): ToolEntry | null {
  for (const t of TOOLS) if (t.id === id) return t;
  return null;
}

/** Milo side: the tool a commands.ts Intent kind belongs to. */
export function toolForIntent(kind: string): ToolEntry | null {
  for (const t of TOOLS) if (t.milo.intents.includes(kind)) return t;
  return null;
}

/** Milo side: the tool an AI router kind belongs to. A Kit route with no app returns null on purpose. */
export function toolForRoute(kind: string, app?: string): ToolEntry | null {
  for (const t of TOOLS) {
    for (const r of t.milo.routes) {
      if (r.kind === kind && r.app === app) return t;
    }
  }
  return null;
}

/** Main side: the tool that owns an IPC channel. */
export function toolForChannel(channel: string): ToolEntry | null {
  for (const t of TOOLS) if (t.run.channels.includes(channel)) return t;
  return null;
}

/** One line per tool for Milo, from static fields only. */
export function toolListForMilo(): string {
  return TOOLS.map((t) => `- ${t.title}: ${t.what}`).join("\n");
}
