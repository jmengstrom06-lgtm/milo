import { describe, it, expect } from "vitest";
import { isDeepStrictEqual } from "node:util";
import {
  TOOLS,
  WORKSPACES,
  NOT_TOOL_INTENTS,
  NOT_TOOL_ROUTES,
  LATER_CHANNELS,
  notToolIntent,
  notToolRoute,
  laterToolOfChannel,
  toolById,
  toolForIntent,
  toolForRoute,
  toolForChannel,
  toolListForMilo,
} from "../src/main/toolRegistry";

// Slice A of the tool registry (see the spec: tool-registry-spec.md, section 5, checks 1 to 10).
// Every expected value below is written out from the spec. None of it is computed from the registry.
// Slice B0 (plan milo-slice-b-plan.md) adds checks 11 to 17 at the end of this file.

const IDS = ["homework", "study", "planner", "deadlines", "preflight", "research"];

const EXPECTED_WORKSPACES = ["Writing", "Solve", "Study", "Research", "Notes", "Create", "Planner", "All Tools"];

const EXPECTED_WORKSPACE_OF: Record<string, string> = {
  homework: "Solve",
  study: "Study",
  planner: "Planner",
  deadlines: "Planner",
  preflight: "All Tools",
  research: "Research",
};

const APP = "src/renderer/App.tsx";

// Slice B0 changes (plan: milo-slice-b-plan.md, "B0 contents"): more channels claimed, the in_app door, parsePlanVoice,
// machine-readable `steps` and `doors` (data only; nothing reads them yet).
const EXPECTED_ENTRIES = {
  homework: {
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
  study: {
    id: "study",
    title: "Study kit",
    what: "Makes worked examples, practice problems, flashcards and practice tests, and checks answers.",
    workspace: "Study",
    run: {
      // the three kit:study-files / kit:study-index channels and index_materials: added for the study kit, waiting for Jake's OK
      // the six exam map channels (kit:study-map..., kit:study-file-..., kit:study-pieces) and build_exam_map: the same
      // kit:study-piece (the page behind a receipt) and verify_items: the same
      // Today's 10 (kit:study-today, -start, kit:study-score, kit:study-ready) and review_today: the same
      // kit:study-lesson, kit:study-lesson-resume and teach_lesson (a lesson from the stored guide or topic): the same
      channels: ["kit:study", "kit:check", "kit:mark", "kit:mastery", "kit:weak", "milo:study-section", "milo:study-stop", "kit:guide", "kit:guide-docs", "kit:study-files", "kit:study-files-set", "kit:study-index", "kit:study-map", "kit:study-map-refresh", "kit:study-map-say", "kit:study-file-add", "kit:study-file-remove", "kit:study-pieces", "kit:study-piece", "kit:study-today", "kit:study-today-start", "kit:study-score", "kit:study-ready", "kit:study-lesson", "kit:study-lesson-resume"],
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
  planner: {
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
  deadlines: {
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
      { via: "localRoute", file: "src/renderer/localRoute.ts", at: 'kind: "brief", via: "own", skipCard: true' },
    ],
  },
  preflight: {
    id: "preflight",
    title: "Preflight",
    what: "Checks the work on screen, and against a rubric if given, before the student submits. Never submits.",
    workspace: "All Tools",
    run: {
      channels: ["milo:preflight"],
      claims: ["milo:preflight"],
      main: [{ channel: "milo:preflight", file: "src/main/brain.ts", fn: "preflightCheck" }],
    },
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
  research: {
    id: "research",
    title: "Research",
    what: "Looks things up live on the web and answers with sources.",
    workspace: "Research",
    run: {
      channels: ["milo:research", "milo:research-stop"],
      claims: ["milo:research"],
      main: [{ channel: "milo:research", file: "src/main/research.ts", fn: "research" }],
    },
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
};

const EXPECTED_LATER = ["look", "sweep", "quiz", "paper", "edit_paper", "cite", "cite_page", "discussion", "classes", "reading", "build", "watch", "d2lclass", "task", "chain"];
const EXPECTED_MILO = ["goto", "mode", "answer", "show", "copy", "practice", "skip", "repeat", "talk_speed", "close", "hush", "resume", "activity", "handle", "home", "undo", "feedback", "fill", "yes", "no", "chat"];

function deepFrozenProblems(value: unknown, path: string, out: string[]) {
  if (value === null || typeof value !== "object") return;
  if (!Object.isFrozen(value)) out.push(path);
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) deepFrozenProblems(v, `${path}.${k}`, out);
}

describe("tool registry (behavior)", () => {
  it("check 1: the six ids, in order, each once", () => {
    const ids = TOOLS.map((t) => t.id);
    expect(ids).toEqual(IDS);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("check 1b: every entry matches the spec data exactly", () => {
    const differs: string[] = [];
    for (const id of IDS) {
      const entry = TOOLS.find((t) => t.id === id);
      if (!entry) differs.push(`${id} (missing)`);
      else if (!isDeepStrictEqual(JSON.parse(JSON.stringify(entry)), (EXPECTED_ENTRIES as Record<string, unknown>)[id])) differs.push(id);
    }
    expect(differs, `entries that differ from the spec: ${differs.join(", ")}`).toEqual([]);
    for (const id of IDS) {
      const entry = TOOLS.find((t) => t.id === id);
      expect(JSON.parse(JSON.stringify(entry)), `entry ${id} differs from the spec`).toEqual((EXPECTED_ENTRIES as Record<string, unknown>)[id]);
    }
  });

  it("check 2: every entry is filled in and its text is safe for Milo", () => {
    expect([...WORKSPACES]).toEqual(EXPECTED_WORKSPACES);
    for (const t of TOOLS) {
      expect(t.title.length, `${t.id} title`).toBeGreaterThan(0);
      expect(t.what.length, `${t.id} what`).toBeGreaterThan(0);
      expect(t.run.channels.length, `${t.id} run.channels`).toBeGreaterThan(0);
      expect(t.run.claims.length, `${t.id} run.claims`).toBeGreaterThan(0);
      expect(t.run.main.length, `${t.id} run.main`).toBeGreaterThan(0);
      expect(t.studentClick.why.length, `${t.id} studentClick.why`).toBeGreaterThan(0);
      expect(t.what.length, `${t.id} what is at most 120 characters`).toBeLessThanOrEqual(120);
      expect(t.what.replaceAll("D2L", ""), `${t.id} what has a digit (the name D2L is allowed)`).not.toMatch(/[0-9]/);
      expect(t.what, `${t.id} what has an @`).not.toContain("@");
      expect(t.what, `${t.id} what has http`).not.toContain("http");
      expect(t.what, `${t.id} what has an em dash`).not.toContain("\u2014");
      expect((WORKSPACES as readonly string[]).includes(t.workspace), `${t.id} workspace ${t.workspace}`).toBe(true);
    }
  });

  it("check 3: nothing submits, and only the planner needs the student's click", () => {
    for (const t of TOOLS) {
      expect(t.submits, `${t.id} submits`).toBe(false);
      expect(t.studentClick.needed, `${t.id} studentClick.needed`).toBe(t.id === "planner");
    }
    expect(TOOLS.filter((t) => t.studentClick.needed).map((t) => t.id)).toEqual(["planner"]);
  });

  it("check 4: each tool sits in its workspace", () => {
    for (const t of TOOLS) expect(t.workspace, `${t.id} workspace`).toBe(EXPECTED_WORKSPACE_OF[t.id]);
    expect(TOOLS.length).toBe(Object.keys(EXPECTED_WORKSPACE_OF).length);
  });

  it("check 5: same entry both ways (button and Milo get the very same object)", () => {
    const pairs: [string, ReturnType<typeof toolById>, ReturnType<typeof toolById>][] = [
      ["research / intent research", toolById("research"), toolForIntent("research")],
      ["preflight / intent checkwork", toolById("preflight"), toolForIntent("checkwork")],
      ["deadlines / intent brief", toolById("deadlines"), toolForIntent("brief")],
      ["planner / intent week", toolById("planner"), toolForIntent("week")],
      ["study / route kit study", toolById("study"), toolForRoute("kit", "study")],
      ["planner / route kit planner", toolById("planner"), toolForRoute("kit", "planner")],
      ["deadlines / route brief", toolById("deadlines"), toolForRoute("brief")],
      ["research / channel milo:research-stop", toolById("research"), toolForChannel("milo:research-stop")],
      ["homework / channel milo:assignment-write", toolById("homework"), toolForChannel("milo:assignment-write")],
    ];
    for (const [name, a, b] of pairs) {
      expect(a, `${name}: button side is null`).not.toBeNull();
      expect(b, `${name}: Milo side is null`).not.toBeNull();
      expect(b, `${name}: not the same entry`).toBe(a);
      expect(b!.run, `${name}: not the same run object`).toBe(a!.run);
    }
  });

  it("check 6: misses return null", () => {
    expect(toolById("x")).toBeNull();
    expect(toolForIntent("chat")).toBeNull();
    expect(toolForIntent("look")).toBeNull();
    expect(toolForRoute("kit")).toBeNull();
    expect(toolForRoute("kit", "sketch")).toBeNull();
    expect(toolForChannel("milo:quiz")).toBeNull();
    expect(toolForChannel("kit:planner")).toBeNull();
  });

  it("check 7: no intent, route or channel maps to two entries", () => {
    const intents = new Map<string, string[]>();
    const routes = new Map<string, string[]>();
    const channels = new Map<string, string[]>();
    const add = (m: Map<string, string[]>, key: string, id: string) => m.set(key, [...(m.get(key) ?? []), id]);
    for (const t of TOOLS) {
      for (const k of t.milo.intents) add(intents, k, t.id);
      for (const r of t.milo.routes) add(routes, `${r.kind}|${r.app ?? ""}`, t.id);
      for (const c of t.run.channels) add(channels, c, t.id);
    }
    const twice: string[] = [];
    for (const [label, m] of [["intent", intents], ["route", routes], ["channel", channels]] as const) {
      for (const [key, ids] of m) if (ids.length > 1) twice.push(`${label} ${key} is in ${ids.join(" and ")}`);
    }
    expect(twice, twice.join("\n")).toEqual([]);
    // and the lookups agree with the entries
    for (const t of TOOLS) {
      for (const k of t.milo.intents) expect(toolForIntent(k), `intent ${k}`).toBe(t);
      for (const r of t.milo.routes) expect(toolForRoute(r.kind, r.app), `route ${r.kind} ${r.app ?? ""}`).toBe(t);
      for (const c of t.run.channels) expect(toolForChannel(c), `channel ${c}`).toBe(t);
    }
  });

  it("check 8: everything is frozen and cannot be changed", () => {
    const loose: string[] = [];
    deepFrozenProblems(TOOLS, "TOOLS", loose);
    deepFrozenProblems(NOT_TOOL_INTENTS, "NOT_TOOL_INTENTS", loose);
    expect(Object.isFrozen(TOOLS)).toBe(true);
    expect(Object.isFrozen(NOT_TOOL_INTENTS)).toBe(true);
    for (const t of TOOLS) expect(Object.isFrozen(t), `entry ${t.id}`).toBe(true);
    expect(loose, `not frozen: ${loose.join(", ")}`).toEqual([]);
    expect(() => {
      (TOOLS[0] as { title: string }).title = "x";
    }).toThrow();
  });

  it("check 9: toolListForMilo is static, short and clean", () => {
    expect(toolListForMilo.length).toBe(0);
    const text = toolListForMilo();
    const lines = text.split("\n");
    expect(lines.length).toBe(6);
    lines.forEach((line, i) => expect(line).toBe(`- ${TOOLS[i].title}: ${TOOLS[i].what}`));
    expect(toolListForMilo()).toBe(text);
    expect(text.replaceAll("D2L", ""), "list has a digit (the name D2L is allowed)").not.toMatch(/[0-9]/);
    expect(text).not.toContain("@");
    expect(text).not.toContain("http");
    expect(text.length).toBeLessThan(1200);
  });

  it("check 10: NOT_TOOL_INTENTS has exactly the 36 spec keys", () => {
    const expected: Record<string, string> = {};
    for (const k of EXPECTED_LATER) expected[k] = "later";
    for (const k of EXPECTED_MILO) expected[k] = "milo";
    expect(Object.keys(expected).length).toBe(36);
    expect({ ...NOT_TOOL_INTENTS }).toEqual(expected);
    const toolKinds = new Set(TOOLS.flatMap((t) => [...t.milo.intents]));
    const both = Object.keys(NOT_TOOL_INTENTS).filter((k) => toolKinds.has(k));
    expect(both, `in both a tool and NOT_TOOL_INTENTS: ${both.join(", ")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Slice B0 (no behavior change): the registry as data. Expected values are written out here, not computed.
// ---------------------------------------------------------------------------------------------------------------------
const EXPECTED_ROUTE_LATER = ["look", "task", "sweep", "build", "quiz", "watch", "edit_paper", "cite", "discussion", "reading", "classes"];
const EXPECTED_ROUTE_MILO = ["chat", "move", "close", "open_result", "screen_question", "kit_menu", "hold", "drop", "lockin", "ask", "undo", "lesson"];
const EXPECTED_ROUTE_TOOLS = ["kit", "in_app", "research", "brief", "checkwork"];
const EXPECTED_LATER_CHANNELS: Record<string, string> = {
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
};
const PROTO_KEYS = ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "isPrototypeOf"];

describe("tool registry B0: classification lookups never trust the prototype", () => {
  it("check 11: NOT_TOOL_ROUTES classifies the 23 router kinds that are not tools", () => {
    const expected: Record<string, string> = {};
    for (const k of EXPECTED_ROUTE_LATER) expected[k] = "later";
    for (const k of EXPECTED_ROUTE_MILO) expected[k] = "milo";
    expect(Object.keys(expected).length).toBe(23);
    expect({ ...NOT_TOOL_ROUTES }).toEqual(expected);
    expect(Object.isFrozen(NOT_TOOL_ROUTES)).toBe(true);
    // the five tool route kinds are in a tool entry, never here
    const toolKinds = new Set(TOOLS.flatMap((t) => t.milo.routes.map((r) => r.kind)));
    expect([...toolKinds].sort()).toEqual([...EXPECTED_ROUTE_TOOLS].sort());
    for (const k of toolKinds) expect(Object.keys(NOT_TOOL_ROUTES), `route kind ${k} is a tool and also in NOT_TOOL_ROUTES`).not.toContain(k);
    // 28 in all
    expect(toolKinds.size + Object.keys(NOT_TOOL_ROUTES).length).toBe(28);
  });

  it("check 12: notToolIntent and notToolRoute answer only for the keys they really own", () => {
    expect(notToolIntent("look")).toBe("later");
    expect(notToolIntent("chat")).toBe("milo");
    expect(notToolIntent("research")).toBeNull(); // a tool, not a NOT_TOOL kind
    expect(notToolRoute("sweep")).toBe("later");
    expect(notToolRoute("lesson")).toBe("milo");
    expect(notToolRoute("kit")).toBeNull();
    expect(notToolRoute("in_app")).toBeNull();
    for (const k of PROTO_KEYS) {
      expect(notToolIntent(k), `notToolIntent(${k})`).toBeNull();
      expect(notToolRoute(k), `notToolRoute(${k})`).toBeNull();
      expect(laterToolOfChannel(k), `laterToolOfChannel(${k})`).toBeNull();
    }
  });

  it("check 13: no lookup is fooled by a prototype key", () => {
    for (const k of PROTO_KEYS) {
      expect(toolById(k), `toolById(${k})`).toBeNull();
      expect(toolForIntent(k), `toolForIntent(${k})`).toBeNull();
      expect(toolForRoute(k), `toolForRoute(${k})`).toBeNull();
      expect(toolForRoute("kit", k), `toolForRoute(kit, ${k})`).toBeNull();
      expect(toolForChannel(k), `toolForChannel(${k})`).toBeNull();
    }
  });
});

describe("tool registry B0: channels are claimed, later channels are named", () => {
  it("check 14: the study, homework and deadlines tools own the channels nobody owned", () => {
    expect(toolForChannel("milo:study-section")).toBe(toolById("study"));
    expect(toolForChannel("milo:study-stop")).toBe(toolById("study"));
    expect(toolForChannel("kit:guide")).toBe(toolById("study"));
    expect(toolForChannel("kit:guide-docs")).toBe(toolById("study"));
    expect(toolForChannel("milo:syllabus-pick")).toBe(toolById("homework"));
    expect(toolForChannel("milo:syllabus")).toBe(toolById("homework"));
    expect(toolForChannel("milo:d2l-courses")).toBe(toolById("deadlines"));
  });

  it("check 15: LATER_CHANNELS is exactly the exam, quiz and paper channels, owned by no tool", () => {
    expect({ ...LATER_CHANNELS }).toEqual(EXPECTED_LATER_CHANNELS);
    expect(Object.isFrozen(LATER_CHANNELS)).toBe(true);
    for (const [ch, later] of Object.entries(EXPECTED_LATER_CHANNELS)) {
      expect(laterToolOfChannel(ch), ch).toBe(later);
      expect(toolForChannel(ch), `${ch} must not be a tool channel yet`).toBeNull();
    }
    expect(laterToolOfChannel("milo:research")).toBeNull();
  });
});

describe("tool registry B0: steps and doors (data only, nothing reads them yet)", () => {
  const WRITES = ["none", "google_doc", "calendar"];
  const NEEDS = ["none", "ask", "click"];
  const VIAS = ["button", "fastDecide", "intent", "route", "localRoute", "parse"];

  it("check 16: every tool has steps with a closed vocabulary, and no step writes d2l or submits", () => {
    for (const t of TOOLS) {
      expect(t.steps.length, `${t.id} steps`).toBeGreaterThan(0);
      const names = t.steps.map((s) => s.name);
      expect(new Set(names).size, `${t.id} step names are unique`).toBe(names.length);
      for (const s of t.steps) {
        expect(Object.keys(s).sort(), `${t.id}.${s.name} keys`).toEqual(["name", "needs", "writes"]);
        expect(s.name, `${t.id} step name`).toMatch(/^[a-z][a-z_]*$/);
        expect(WRITES, `${t.id}.${s.name} writes`).toContain(s.writes);
        expect(NEEDS, `${t.id}.${s.name} needs`).toContain(s.needs);
        expect(JSON.stringify(s).toLowerCase(), `${t.id}.${s.name} mentions d2l or submit`).not.toMatch(/d2l|submit/);
        // anything written outside Milo needs the student: a request at least, a click for the calendar
        if (s.writes !== "none") expect(s.needs, `${t.id}.${s.name} writes outside Milo with no ask`).not.toBe("none");
        if (s.writes === "calendar") expect(s.needs, `${t.id}.${s.name} writes the calendar without a click`).toBe("click");
      }
    }
  });

  it("check 17: the writes are the ones the entries say: homework and the study guide to a Google Doc, the planner to the calendar", () => {
    const writes = TOOLS.flatMap((t) => t.steps.filter((s) => s.writes !== "none").map((s) => `${t.id}.${s.name}:${s.writes}:${s.needs}`));
    expect(writes).toEqual([
      "homework.write_to_doc:google_doc:ask",
      "study.build_guide:google_doc:ask",
      "study.guide_to_docs:google_doc:click",
      "planner.add_to_calendar:calendar:click",
      "planner.export_ics:calendar:click",
    ]);
    // the one entry that says the student must click is the one with a calendar step
    expect(TOOLS.filter((t) => t.steps.some((s) => s.writes === "calendar")).map((t) => t.id)).toEqual(["planner"]);
  });

  it("check 18: every tool lists its doors, from a closed set", () => {
    for (const t of TOOLS) {
      expect(t.doors.length, `${t.id} doors`).toBeGreaterThan(0);
      const seen = new Set<string>();
      for (const d of t.doors) {
        expect(Object.keys(d).sort(), `${t.id} door keys`).toEqual(["at", "file", "via"]);
        expect(VIAS, `${t.id} door via ${d.via}`).toContain(d.via);
        expect(d.file.length).toBeGreaterThan(0);
        expect(d.at.length).toBeGreaterThan(0);
        const key = `${d.via}|${d.file}|${d.at}`;
        expect(seen.has(key), `${t.id} lists the door ${key} twice`).toBe(false);
        seen.add(key);
      }
    }
  });

  it("check 19: the extra doors are known: route in_app, localRoute brief (skipCard), fastDecide open_kit, parsePlanVoice, the resume branch", () => {
    for (const app of ["study", "planner"]) expect(toolForRoute("in_app", app), `in_app ${app}`).toBe(toolById(app));
    expect(toolForRoute("in_app")).toBeNull();
    expect(toolForRoute("in_app", "notes")).toBeNull(); // Milo's own apps are not tools
    const door = (id: string, via: string) => toolById(id)!.doors.filter((d) => d.via === via).map((d) => d.at);
    expect(door("deadlines", "localRoute")).toEqual(['kind: "brief", via: "own", skipCard: true']);
    expect(door("study", "fastDecide")).toEqual(['case "open_kit":']);
    expect(door("planner", "fastDecide")).toEqual(['case "open_kit":']);
    expect(toolById("homework")!.milo.decide).toContain("parsePlanVoice");
    expect(door("homework", "parse")).toContain("void resumeHomework(text);");
    expect(door("homework", "parse")).toContain("if (planVoice(text, spoken)) return;");
  });
});
