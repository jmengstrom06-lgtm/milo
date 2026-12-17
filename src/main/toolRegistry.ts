// One shared list of Milo's tools. Pure data and lookups: no imports, no file or network access.
// Nothing imports this file yet (slice A). See VERIFY.md, "Tool registry".

export const WORKSPACES = ["Writing", "Solve", "Study", "Research", "Notes", "Create", "Planner", "All Tools"] as const;
export type Workspace = (typeof WORKSPACES)[number];
export type ToolId = "homework" | "study" | "planner" | "deadlines" | "preflight" | "research";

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
}>;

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
      channels: ["milo:gameplan", "milo:assignment-open", "milo:assignment-route", "milo:assignment-pending", "milo:assignment-discard", "milo:assignment-resume", "milo:assignment-write", "milo:assignment-solve"],
      claims: ["milo:gameplan", "milo:assignment"],
      main: [
        { channel: "milo:gameplan", file: "src/main/homework.ts", fn: "makeGamePlan" },
        { channel: "milo:assignment-open", file: "src/main/assignmentOpen.ts", fn: "openAssignment" },
        { channel: "milo:assignment-solve", file: "src/main/assignmentWork.ts", fn: "solveToDoc" },
      ],
    },
    submits: false,
    studentClick: { needed: false, why: "Writes only into the student's own Google Doc after they ask for it. The student turns it in." },
    milo: { intents: [], routes: [], decide: ["parseHomework"] },
    buttons: [{ file: "src/renderer/home/HomeApp.tsx", calls: "M.home.action(" }],
  },
  {
    id: "study",
    title: "Study kit",
    what: "Makes worked examples, practice problems, flashcards and practice tests, and checks answers.",
    workspace: "Study",
    run: {
      channels: ["kit:study", "kit:check", "kit:mark", "kit:mastery", "kit:weak"],
      claims: ["kit:study", "kit:check", "kit:mark", "kit:mastery", "kit:weak"],
      main: [
        { channel: "kit:study", file: "src/main/kit.ts", fn: "makeStudySet" },
        { channel: "kit:check", file: "src/main/kit.ts", fn: "checkStudy" },
      ],
    },
    submits: false,
    studentClick: { needed: false, why: "Shows study sets inside Milo. Writes nothing outside Milo and never submits anything." },
    milo: { intents: [], routes: [{ kind: "kit", app: "study" }], decide: ["fastDecide"] },
    buttons: [{ file: "src/renderer/kit/KitHost.tsx", calls: "window.milo.kit.study(" }],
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
    milo: { intents: ["week"], routes: [{ kind: "kit", app: "planner" }], decide: ["fastDecide"] },
    buttons: [
      { file: "src/renderer/home/WeekPanel.tsx", calls: "M.week.apply(" },
      { file: "src/renderer/kit/KitHost.tsx", calls: "window.milo.kit.plan(" },
      { file: "src/renderer/kit/PlannerView.tsx", calls: "window.milo.kit.planToCalendar(" },
    ],
  },
  {
    id: "deadlines",
    title: "Deadlines",
    what: "Lists what is due and what is past due, read from D2L.",
    workspace: "Planner",
    run: {
      channels: ["milo:d2l-due", "milo:brief"],
      claims: ["milo:d2l-due", "milo:brief"],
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
