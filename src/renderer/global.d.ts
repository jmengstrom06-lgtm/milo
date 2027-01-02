export {};

/** What writing an assignment came back with: done, or stopped / cut off with the work saved to finish later. */
type MiloWriteResult = { ok: boolean; text: string; url?: string; checks?: { ok: boolean; label: string }[]; connect?: boolean; stopped?: boolean; resumable?: boolean; /** not started: not enough left this month. His answers are kept */ noRoom?: boolean };
declare global {
  /** One item of main's due list (classData.dueRead), as the radar scans it. */
  type MiloDueItem = { title: string; course: string; due: string; due_iso?: string; kind?: string; done?: boolean; checked?: boolean; code?: string; url?: string };
  /** The range D2L's calendar lists in full, what it said is turned in, and what it is still reading the status of. */
  type MiloDueCovers = { from: number; to: number; turnedIn?: { title: string; course: string; due_iso?: string; code?: string }[]; checking?: { title: string; course: string; due_iso?: string; code?: string }[] };
  type GoogleReply = { ok: boolean; text: string; connect?: boolean; link?: string; linkLabel?: string };
  type MiloJobStep = { do: string; done_when: string; status: "todo" | "doing" | "retrying" | "done" | "failed" | "skipped"; tries: number; note?: string };
  type MiloJob = {
    id: string;
    goal: string;
    steps: MiloJobStep[];
    status: "planning" | "running" | "checking" | "done" | "needs_you" | "stuck" | "paused" | "stopped" | "failed";
    createdAt: number;
    updatedAt: number;
    replans: number;
    approved: boolean;
    question?: string;
    summary?: string;
    actions: number;
  };
  type MiloPrefs = { notifyAway: boolean; quiet: boolean; quietFrom: number; quietTo: number; noRecord: string[]; okRecord: string[]; autofill: boolean; preflight: boolean; voiceEngine: "kokoro" | "elevenlabs"; kokoroVoice: string; localLecture: boolean; reportConsent: number; newMilo?: boolean; miloBody?: "light" | "block" | "flat"; newHome?: boolean; talkSpeed?: number };
  type MiloWrongInput = { student: string; milo: string; correction?: string; feature?: string; askedAt?: number | null; answeredAt?: number | null };
  type MiloWrongSent = import("../main/wrongReport").SentReport;
  type MiloEdit = { find: string; replace: string; why: string; kind?: string; op?: "replace" | "insert" | "delete" | "style"; anchor?: string; styles?: string[]; style?: string; oldStyle?: string };
  type MiloPaperRow = { kind: "same" | "changed" | "added" | "removed" | "restyled"; text: string; segs?: { t: string; op: "=" | "+" | "-" }[]; style: string; align?: string; bold?: boolean; bullet?: string; tags: string[]; groups: number[] };
  type MiloReq = { req: string; met: boolean; note?: string };
  type MiloPaperView = { id: string; title: string; source: "gdoc" | "text"; file?: string; summary: string; cant: string; missing: string; unchecked?: string; unmatched?: string; notes: string[]; rows: MiloPaperRow[]; groups: { id: number; why: string; kind: string }[]; wordsBefore: number; wordsAfter: number; requirements: MiloReq[]; assignment: string; answer: string };
  type MiloPaperResult = { ok: true; view: MiloPaperView | null; answer: string; summary: string; cant: string; unmatched?: string; requirements: MiloReq[]; assignment: string } | { ok: false; text: string; connect?: boolean; docs?: { id: string; title: string }[] };
  type MiloEditResult =
    | { ok: true; title: string; summary: string; applied: MiloEdit[]; skipped: number; notes: string[]; wordsBefore: number; wordsAfter: number; docId: string; rubric: boolean; answer?: string; cant?: string; missing?: string }
    | { ok: false; text: string; connect?: boolean; docs?: { id: string; title: string }[] };
  type MiloSource = { kind: "article" | "web"; title: string; authors: string[]; year?: number; date?: string; container?: string; site?: string; url: string; why: string };
  type MiloCiteResult = { ok: true; style: "MLA" | "APA"; sources: MiloSource[]; placed: number; addedList: boolean; applied: MiloEdit[]; docId: string } | { ok: false; text: string; connect?: boolean };
  type MiloPartStatus = { heading: string; target: number; words: number; status: "waiting" | "sources" | "writing" | "done" | "short" | "failed" };
  type MiloAssignProgress = { stage: "plan" | "writing" | "doc" | "done" | "error"; text: string; parts: MiloPartStatus[]; url?: string; live?: string; say?: string };
  type MiloSpec = { parts: { heading: string; words: number }[]; totalWords: number; minSources: number; scholarly: boolean; choices: { id: string; question: string; options: string[]; pick: number }[]; questions: { id: string; question: string; hint: string; part: string }[]; checks: string[]; aiPolicy: string; usedSyllabus: boolean };
  type MiloClassAction = { kind: "none" } | { kind: "forecast"; course: string; letter: string; exam: string } | { kind: "open"; course: string; page: string } | { kind: "discussion"; course: string; topic: string } | { kind: "quiz_prep"; course: string; quiz: string };
  type MiloClassesResult = { ok: true; answer: string; rows: { label: string; value: string; note?: string }[]; course: string; action: MiloClassAction; url?: string } | { ok: false; text: string; signin?: boolean };
  type StudyMapReply = { ok: true; map: import("../main/examMap").ExamMap | null; on: boolean; first: boolean; line: string; site: string; mine: { key: string; title: string }[]; skipped: string[]; offline?: true } | { ok: false; text: string };
  type StudyLessonReply = { ok: true; item: import("./kit/types").LibItem; step?: "stay" | "again" | "next" | "finished"; missed?: boolean; /** its questions follow on onStudyMore */ growing?: true; /** there was one already */ resumed?: true } | { ok: false; text: string };
  type StudyTodayReply = ({ ok: true } & import("../main/studyToday").Look) | { ok: false; text: string };
  type MiloDraft = { subject: string; body: string; replies: { parentId: number; to: string; excerpt: string; body: string }[]; checklist: string[]; /** left for the student to fill in */ spots: number };
  type MiloDraftResult =
    | { ok: true; draft: MiloDraft; course: string; topic: string; prompt: string; due: string | null; req: { minWords: number; replies: number }; already: boolean; repliesOnly?: boolean; url: string; voice: boolean; classNote?: string }
    | { ok: false; text: string; signin?: boolean };
  type MiloReadResult =
    | { ok: true; title: string; course: string; noteId: string; studyId: string | null; pages: number; terms: number; cards: number; alerts: number; quiz: { q: string; choices: string[]; correct: number; why: string }[]; summary: string; /** read before: no AI was asked */ free?: true; /** pages he could not read */ missed?: string }
    | { ok: false; text: string };
  type MiloRect = { x: number; y: number; width: number; height: number };
  type MiloCheckItem = { id: string; label: string; ok: boolean | null; detail: string; fix?: { kind: string; label: string } };
  type MiloRuleLevel = "none" | "study" | "credit" | "allowed" | "unclear";
  type MiloRules = Record<string, { course: string; level: MiloRuleLevel; quote: string; readAt: number; source: string }>;
  type MiloPause = { on: boolean; since: number | null; until: number | null };
  type MiloActivity = {
    id: string;
    at: number;
    kind: "calendar" | "email_draft" | "email_sent" | "doc" | "memory" | "job" | "app" | "web" | "classes";
    title: string;
    detail?: string;
    link?: string;
    noUndo?: string;
    undone?: number;
    undoNote?: string;
    undoError?: string;
    canUndo: boolean;
    proof?: { level: "confirmed" | "checked" | "tried"; how: string };
    source?: { label: string; url?: string };
  };
  type PlanStep = { text: string; minutes: number; kind: "read" | "solve" | "write" | "research" | "review" | "submit"; detail: string };
  type GamePlan = { found: boolean; title: string; course: string; due: string; steps: PlanStep[]; total_minutes: number; say: string; missing: string };

  type MiloFluxEvent =
    | { type: "open" }
    | { type: "start"; turn: number }
    | { type: "update"; turn: number; text: string }
    | { type: "resumed"; turn: number }
    | { type: "end"; turn: number; text: string; confidence: number; trigger?: string }
    | { type: "closed"; reason: string }
    | { type: "error"; text: string };
  type MiloFocusState = {
    status: "work" | "distracted" | "neutral";
    label?: string;
    app: string;
    box?: MiloBox | null;
  };
  type MiloRoute = {
    kind: "chat" | "look" | "task" | "research" | "move" | "close" | "open_result" | "screen_question" | "kit" | "in_app" | "kit_menu" | "hold" | "drop" | "sweep" | "build" | "quiz" | "brief" | "watch" | "checkwork" | "lockin" | "ask" | "edit_paper" | "cite" | "discussion" | "reading" | "undo" | "classes" | "lesson" | "aevos" | "lecture" | "make";
    place?: import("../main/aevosPlaces").AevosPlace;
    class_name?: string;
    chat?: string;
    lesson_action?: import("../main/brain").LessonAction;
    part?: string;
    choices?: { label: string; say: string }[];
    minutes?: number;
    mode?: MiloMode;
    followUp?: boolean;
    where?: string;
    question?: string;
    on?: boolean;
    after?: string;
    app?: string;
    target?: string;
    request?: string;
    failed?: boolean;
  };
  type MiloMode = "teach" | "help" | "do";
  type MiloStep = { say: string; write: string; part?: string };
  type MiloPlan = import("../main/lessonParts").LessonPlan;
  type MiloAgain = import("../main/lessonParts").Again;
  type MiloLesson = {
    found: boolean;
    target: { x: number; y: number; width: number; height: number } | null;
    topic: string;
    intro: string;
    steps: MiloStep[];
    answer: string;
    check_question: string;
    summary: string;
    others?: unknown[];
  };
  type MiloOther = { label: string; box: MiloBox };
  type QuizQ = { q: string; choices: string[]; correct: number; explain: string };
  type SweepItem = {
    label: string;
    work: string;
    answer: string;
    box: MiloBox;
    kind: "type" | "choose" | "select" | "none";
    point: { x: number; y: number } | null;
    screen: { x: number; y: number } | null;
    later?: boolean; // too close to the bottom edge: do it after the next scroll
    place?: number; // which spot of the page it is, and whether more of it shows now (samePlace.ts)
    fuller?: boolean;
    printed?: boolean; // only when showing answers: its number is on the page
  };
  type MiloBox = { x: number; y: number; width: number; height: number };
  type Err = { ok: false; text: string; /** a quiz or a test they are taking: theirs alone (theirTest.ts) */ theirs?: true };
  type ResearchEvent =
    | { type: "status"; text: string }
    | { type: "query"; text: string }
    | { type: "sources"; items: { url: string; title: string; age?: string }[] }
    | { type: "reset" }
    | { type: "text"; delta: string }
    | { type: "cite"; url: string; title: string }
    | { type: "done"; answer: string; top: string | null; live: boolean; report?: { text: string; course: string; saved: boolean; sources: number; opened: number } }
    | { type: "error"; text: string };

  // Electron <webview> (live web pages inside the research panel)
  namespace JSX {
    interface IntrinsicElements {
      webview: { src?: string; style?: Record<string, string | number>; className?: string; partition?: string; ref?: unknown; key?: string | number };
    }
  }

  interface Window {
    milo: {
      lib: {
        save: (item: { id?: string; classId?: string | null; app: import("./kit/types").LibApp; title: string; data: unknown; base?: number }) => Promise<import("./kit/types").LibItem | null>;
        list: (f?: { classId?: string | null | "all"; app?: import("./kit/types").LibApp | "all" }) => Promise<import("./kit/types").LibItem[]>;
        move: (id: string, classId: string | null) => Promise<import("./kit/types").LibItem | null>;
        remove: (id: string) => Promise<boolean>;
        counts: () => Promise<Record<string, Record<import("./kit/types").LibApp, number>>>;
      };
      kit: {
        /** This class's topics, by topicKey (main/topicKey.ts). */
        mastery: () => Promise<Record<string, { name: string; right: number; wrong: number; mastery: number | null; due: number; missed: boolean }>>;
        study: (request: string, mode: import("./kit/types").StudyMode, count: number, context?: string, /** topics: topic keys of the Exam Map. id: the name this set goes by. stop: the student left the request with this id */ extra?: { topics?: string[]; id?: string; stop?: string }) => Promise<import("./kit/types").Res<import("./kit/types").StudySet & { /** opened early: the rest comes on onStudyMore */ growing?: true }>>;
        check: (item: { id?: string; prompt: string; answer: string; skill?: string }, answer: string) => Promise<import("./kit/types").Res<{ correct: boolean; feedback: string }>>;
        mark: (skill: string, correct: boolean, item?: string) => Promise<boolean>;
        weak: () => Promise<{ skill: string; right: number; wrong: number; mastery: number | null; due: number }[]>;
        sketch: (request: string, context?: string) => Promise<import("./kit/types").Res<import("./kit/types").Sketch>>;
        image: (prompt: string) => Promise<{ ok: true; b64: string } | { ok: false; text: string }>;
        hasImages: () => Promise<boolean>;
        tableOps: (request: string, t: { columns: string[]; rows: (string | number)[][] }, stats: string) => Promise<import("./kit/types").Res<{ ops: import("./kit/types").TableOp[]; say: string }>>;
        table: (request: string) => Promise<import("./kit/types").Res<import("./kit/types").Table>>;
        notes: () => Promise<import("./kit/types").Note[]>;
        saveNote: (n: Partial<import("./kit/types").Note>) => Promise<import("./kit/types").Note>;
        deleteNote: (id: string) => Promise<boolean>;
        makeNote: (request: string) => Promise<import("./kit/types").Res<import("./kit/types").NoteDraft>>;
        exportNote: (n: import("./kit/types").Note) => Promise<boolean>;
        askNotes: (q: string) => Promise<import("./kit/types").Res<{ answer: string; note_id: string | null }>>;
        pocket: () => Promise<import("./kit/types").PocketItem[]>;
        hold: (text?: string) => Promise<{ ok: true; item: import("./kit/types").PocketItem } | { ok: false; text: string }>;
        pocketCopy: (id: string) => Promise<boolean>;
        pocketRemove: (id: string) => Promise<boolean>;
        plan: (request: string, items: { title: string; course: string; due: string }[]) => Promise<import("./kit/types").Res<import("./kit/types").Plan>>;
        copy: (text: string) => Promise<boolean>;
        planToCalendar: (plan: import("./kit/types").Plan) => Promise<boolean>;
        copyImage: (dataUrl: string) => Promise<boolean>;
        saveImage: (dataUrl: string, name: string) => Promise<string | null>;
        openCsv: (title: string, columns: string[], rows: (string | number)[][]) => Promise<boolean>;
        classes: () => Promise<import("./kit/types").ClassStore>;
        saveClasses: (classes: import("./kit/types").Klass[], active: string | null) => Promise<import("./kit/types").ClassStore>;
        setActiveClass: (id: string | null) => Promise<import("./kit/types").ClassStore>;
        classFor: (text: string) => Promise<import("./kit/types").Klass | null>;
        /** A Kit task starts: its class, decided once (or Milo's "which class?" question). */
        taskClass: (q: { request: string; app?: string; portal?: string; classId?: string | null; soft?: boolean; followUp?: boolean; lesson?: string; context?: string }) => Promise<{ task: number; classId: string | null; how: string; class: import("./kit/types").Klass | null; suggest: { id: string; label: string }[]; ask: { question: string; options: { id: string; label: string }[] } | null }>;
        fileCheck: (q: { content: string; classId: string | null }) => Promise<{ ok: true } | { ok: false; question: string; options: { id: string; label: string }[] }>;
        guide: (request: string, portal?: string) => Promise<
          | { ok: true; kind: "built"; say: string; noteId: string; docUrl: string | null; connect: boolean; reconnect: boolean; sources: string[]; fromClass: boolean; title: string }
          | { ok: true; kind: "ask"; say: string }
          | { ok: false; text: string }
        >;
        guideToDocs: (noteId: string) => Promise<{ ok: true; url: string; text: string } | { ok: false; text: string }>;
        /** While kit.study works: "Writing questions", and for which set. */
        onStudyProgress: (fn: (t: string, id: string) => void) => () => void;
        /** Questions for a set that was opened early (its `id`). `done`: these are the last. */
        onStudyMore: (fn: (m: import("../main/classSet").More) => void) => () => void;
        onGuideProgress: (fn: (t: string) => void) => () => void;
        /** "Use my class files for studying", per class. `first`: Milo has not used them yet, so he says once that he does. */
        studyFiles: (classId: string) => Promise<{ ok: true; on: boolean; first: boolean; files: number; unreadable: { title: string; why: string }[]; /** read only in part: "only the first 300 of 400 pages" */ cut: { title: string; read: number; of: number; text: string }[]; at: number } | { ok: false; text: string }>;
        setStudyFiles: (classId: string, on: boolean) => Promise<{ ok: true; on: boolean } | { ok: false; text: string }>;
        /** Read what is new in the class's files. Off or offline: nothing was read, nothing was lost. */
        studyIndex: (classId: string, portal: string) => Promise<{ ok: true; files: number; unreadable: number; more: number; added: string[]; changed: string[]; removed: string[]; at: number } | { ok: true; off: true } | { ok: true; offline: true } | { ok: false; text: string }>;
        /** The Exam Map of a class (main/examMap.ts), from this Mac, at once. `site`: the school's D2L, the only place its
         *  files may open. `mine`: files the student added. `skipped`: keys of the topics they skipped. */
        studyMap: (classId: string) => Promise<StudyMapReply>;
        refreshStudyMap: (classId: string, portal: string) => Promise<StudyMapReply>;
        sayStudyMap: (classId: string, said: import("../main/examMap").StudentSaid) => Promise<StudyMapReply>;
        addStudyFile: (classId: string) => Promise<{ ok: true; added: string[]; problems: { name: string; why: string }[] } | { ok: false; text: string }>;
        removeStudyFile: (classId: string, key: string) => Promise<{ ok: true } | { ok: false; text: string }>;
        /** The page behind a receipt, from this Mac. */
        studyPiece: (classId: string, pieceId: string) => Promise<import("./kit/types").StudyPage | { ok: false; text: string }>;
        /** Today's 10 (main/studyToday.ts). `due`: what the window already knows is due. `building`: today's set is being made. */
        studyToday: (portal: string, due?: { title: string; course: string; due_iso?: string; kind?: string }[]) => Promise<StudyTodayReply>;
        /** Today's questions for one class; the rest of them follow on onStudyTodayMore under the set's `id`. */
        startStudyToday: (classId: string, size?: number) => Promise<import("./kit/types").Res<import("./kit/types").StudySet & { id: string; classId: string; growing?: true }>>;
        /** The student is on question `at` of the open set `id`: near its end the next ones are made. */
        studyTodayAt: (classId: string, id: string, at: number) => Promise<unknown>;
        onStudyTodayMore: (fn: (m: import("../main/classSet").More) => void) => () => void;
        /** A lesson from a study guide or an exam topic (main/studyLessonIpc.ts): start one, go on after a section, start it
         *  over, or one more example after question `another` was missed. The item is the library item, saved. */
        studyLesson: {
          (q: { classId: string; from: { kind: "topic" | "guide"; id: string; title: string } } | { id: string; over?: boolean }): Promise<StudyLessonReply>;
          /** `ahead`: nobody pressed for it yet; none when the AI budget is low. */
          (q: { id: string; another: string; ahead?: boolean }): Promise<{ ok: true; items: import("./kit/types").StudyItem[] } | { ok: false; text: string }>;
          /** Does Today's 10 have a plan for its class? */
          (q: { id: string; planned: true }): Promise<{ ok: true; planned: boolean } | { ok: false; text: string }>;
        };
        /** The lesson to go on with, of one class or of all (null). */
        studyLessonResume: (classId: string | null) => Promise<{ ok: true; lesson: import("../main/lessonPlace").Resume | null } | { ok: false; text: string }>;
        /** How the exam went; null: skipped. */
        studyScore: (classId: string, exam: string, score: number | null) => Promise<{ ok: true; line: string } | { ok: false; text: string }>;
        studyReady: (classId: string) => Promise<{ ok: true; ready: import("../main/studyPlan").Ready[]; estimate: import("../main/studyPlan").Estimate } | { ok: false; text: string }>;
        onStudyIndexProgress: (fn: (p: { classId: string; done: number; total: number }) => void) => () => void;
        parseClasses: (text: string, useScreen: boolean) => Promise<import("./kit/types").Res<{ classes: { name: string; code?: string; subject: import("./kit/types").Subject }[]; say: string }>>;
      };
      log: (src: string, ev: string, data?: Record<string, unknown>) => void;
      flag: (note?: string) => Promise<{ file: string; dir: string }>;
      openLogs: () => void;
      fluxAvailable: () => Promise<boolean>;
      fluxOpen: () => Promise<boolean>;
      fluxAudio: (pcm: ArrayBuffer) => void;
      fluxForce: () => void;
      fluxClose: () => void;
      onFlux: (fn: (e: MiloFluxEvent) => void) => () => void;
      saveClip: (wav: ArrayBuffer, addressed: boolean) => void;
      wakePrepare: () => Promise<void>;
      partDo: (a: { problem: string; topic: string; part: string; taught: string; mode?: "teach" | "help" | "do" }) => Promise<{ ok: true; steps: { say: string; write: string }[]; answer: string } | { ok: false; why: string }>;
      wakeCheck: (wav: ArrayBuffer, cmds?: { lesson: boolean; waiting: boolean; single?: boolean; answering?: boolean; barged?: boolean; about?: string; answer?: { question: string; answer: string }; answerOnly?: boolean } | null) => Promise<"woke" | "woke_alone" | "woke_fuzzy" | "no" | "unavailable" | "busy" | `cmd:${string}` | `said:${string}`>;
      wakeFeed: (pcm: ArrayBuffer, at: number) => Promise<import("./ears").EngineReply>;
      wakeReset: () => void;
      micLive: (on: boolean) => void;
      onMicToggle: (fn: () => void) => () => void;
      onShutdown: (fn: () => Promise<void> | void) => () => void;
      quietLog: (ms: number) => void;
      clipsInfo: () => Promise<{ count: number; logs: number }>;
      clipsDelete: () => Promise<number>;
      bridgeStatus: () => Promise<boolean | "old">;
      screenAsk: (q: string) => Promise<{ ok: boolean; text: string }>;
      gameplan: (hint: string, brief?: { text: string; url: string; title: string }) => Promise<{ ok: true; data: GamePlan } | { ok: false; text: string }>;
      assignmentOpen: (q: { portal: string; title: string; course: string; show?: boolean }) => Promise<{ ok: true; kind: "assignment" | "quiz" | "discussion"; name: string; course: string; due: string | null; url: string; text: string; missing?: string[] } | { ok: false; text: string; signin?: boolean }>;
      chromeD2lState: (portal: string) => Promise<{ state: "d2l" | "signin" | "other"; url: string }>;
      assignmentPending: () => Promise<{ name: string; course: string; done: number; of: number } | null>;
      assignmentResume: () => Promise<MiloWriteResult>;
      assignmentDiscard: () => Promise<boolean>;
      assignmentRoute: (q: { portal: string; title: string; course: string; show?: boolean; noSyllabus?: boolean; chosen?: "writing" | "problems" | "other" }) => Promise<{ ok: true; need?: "syllabus"; why?: string; ask?: ("writing" | "problems" | "other")[]; route: "writing" | "problems" | "discussion" | "quiz" | "other" | "ask"; name: string; course: string; url: string; text: string; words: number; sources: boolean; spec?: MiloSpec | null } | { ok: false; text: string; signin?: boolean }>;
      assignmentWrite: (name?: string, answers?: Record<string, string | string[]>) => Promise<MiloWriteResult>;
      syllabusPick: () => Promise<{ ok: boolean; text: string }>;
      assignmentSolve: (portal: string) => Promise<MiloWriteResult>;
      macSay: (text: string) => Promise<{ ok: true; audio: string } | { ok: false; text: string }>;
      onFlag: (fn: () => void) => () => void;
      setClickable: (clickable: boolean) => void;
      frogRect: (r: { x: number; y: number; width: number; height: number }, /** the card with the answers; null = it is gone */ card?: MiloBox | null) => void;
      ask: (history: { role: "user" | "assistant"; content: string }[]) => Promise<{ ok: boolean; text: string }>;
      route: (
        text: string,
        ctx?: { researchOpen?: boolean; researchTopic?: string; inLesson?: boolean; lessonTopic?: string; lessonProblem?: string; lessonParts?: string; lessonPart?: string; lessonMode?: string; lessonSaid?: string; toolOpen?: string; kitOpen?: string; quizOpen?: boolean; lockinOn?: boolean; lastCommand?: string }
      ) => Promise<MiloRoute>;
      /** The one conversation state (src/main/convoState.ts): resolve a turn first, and say what was shown or done. */
      convo: {
        resolve: (
          text: string,
          portal?: string,
          local?: boolean
        ) => Promise<
          | { kind: "none" }
          | { kind: "rewrite"; text: string; why: string; item?: { title: string; course?: string | null; due?: string | null; kind?: string | null } | null }
          | { kind: "clarify"; text: string }
          | { kind: "reply"; text: string }
        >;
        note: (
          n: { portal?: string } & (
            | { type: "list"; kind: "due" | "rows"; items: { title: string; course?: string; due?: string; kind?: string }[]; total?: number; checking?: number; days?: number | null }
            | { type: "did"; what: string }
            | { type: "doc"; kind: "doc" | "worksheet" | "guide" | "paper"; title: string; url?: string }
            | { type: "item"; title: string; course?: string; due?: string }
          )
        ) => void;
        /** A new discussion ask while a draft is open: the question to ask first, or null. */
        draftGuard: (ask: string) => Promise<string | null>;
      };
      look: (mode: MiloMode, request: string, focus?: MiloBox | null, again?: MiloAgain | null, opts?: { stream?: boolean; snap?: boolean; run?: number } | null) => Promise<{ ok: true; lesson: MiloLesson; box: MiloBox | null; others: MiloOther[]; plan?: MiloPlan | null; area?: boolean; label?: string; cached?: boolean; streamed?: boolean } | Err>;
      /** Take the screenshot now (quietly), for a look that is about to start. */
      precapture: () => Promise<{ ok: boolean }>;
      /** Forget reusable lessons ("explain it differently"). */
      lookForget: () => void;
      /** The fast look's progress: captured, located (the box), each lesson line, restart, done. */
      onLookProgress: (fn: (ev: import("../main/lookFast").LookEvent | { kind: "captured"; early?: boolean }) => void) => () => void;
      /** A chat answer, streamed: onAskChunk gets its text as it arrives; resolves to the whole answer. */
      askStream: (id: string, history: { role: "user" | "assistant"; content: string }[], remember?: boolean, /** typed in Aevos: read on a page, so as long as it needs */ page?: boolean) => Promise<{ ok: boolean; text: string; /** he had begun, and a stronger model answered instead: this takes the place of what was said */ anew?: true }>;
      /** An answer started early (remember=false) was used: let Milo note it like any other. */
      askUsed: (id: string) => void;
      /** Stop a streamed answer (and stop paying for it). */
      askAbort: (id: string) => void;
      /** The picture and the small locate call only, for an ask that is about to be decided (no lesson yet). */
      lookPrepare: (request: string) => Promise<{ ok: true; box: MiloBox; label: string } | { ok: false; which?: boolean }>;
      lookPrepareDrop: () => void;
      onAskChunk: (fn: (c: { id: string; text: string }) => void) => () => void;
      /** Where the lesson's problem is now (found on the Mac from a screenshot: no AI, nothing leaves the Mac). */
      regionCheck: (whose?: "tags") => Promise<{ ok: true; moved: boolean; found: boolean; from: MiloBox | null; to: MiloBox | null; /** the part of the problem that can be seen (screen points); null = all of it */ vis?: { top: number; bottom: number } | null; partial: boolean; settled: boolean; ms: number; /** nothing to say this time (no lesson region, or it was just replaced): leave the box as it is */ skip?: boolean; /** it was still where it was (the cheap check) */ quick?: boolean; /** ms the screenshot took */ cap?: number; /** the tags: is each question's own text there? */ seen?: boolean[] }>;
      /** "Look again": one small call finds the problem in a fresh picture. Only on the student's own move. */
      regionRelocate: () => Promise<{ ok: boolean; why?: string; from?: MiloBox; to?: MiloBox; vis?: { top: number; bottom: number } | null; changed?: boolean }>;
      /** The lesson is over (or a new look starts): stop watching its problem. */
      regionClear: () => void;
      /** The main display as a live-feed source: its id, its size in pixels, its width in points, and where the
       *  overlay's (0, 0) sits on it (points). null = not available. */
      feedSource: () => Promise<{ id: string; width: number; height: number; ptWidth: number; offX: number; offY: number } | null>;
      /** A lesson made earlier is shown now: follow its problem from the screen as it is at this moment (local). */
      regionSet: (box: MiloBox, label: string, request: string) => Promise<{ ok: boolean }>;
      refine: (box: MiloBox, topic: string) => Promise<{ ok: true; box: MiloBox } | Err>;
      check: (lesson: MiloLesson, answer: string) => Promise<{ ok: true; data: { correct: boolean; feedback: string; not_an_answer?: boolean } } | Err>;
      practice: (lesson: MiloLesson) => Promise<{ ok: true; data: { problems: { question: string; answer: string }[] } } | Err>;
      stt: (audio: ArrayBuffer) => Promise<{ ok: true; text: string } | Err>;
      micAccess: () => Promise<boolean>;
      tts: (text: string, urgent?: boolean, around?: { previous?: string; next?: string }) => Promise<{ ok: true; audio: string; engine?: "kokoro" | "elevenlabs" } | Err>;
      account: () => Promise<{ signedIn: boolean; email: string; guest?: boolean; /** the email of a sign-in that ran out */ again?: string; /** about to start again, for someone else */ restarting?: true; /** another student's things are kept on this Mac */ others?: true }>;
      accountSend: (email: string) => Promise<{ ok: boolean; text: string }>;
      perms: () => Promise<{ mic: boolean; screen: boolean; hands: boolean }>;
      profileGet: () => Promise<Record<string, string>>;
      profileSet: (patch: Record<string, string>) => Promise<Record<string, string>>;
      feedFetch: (url: string) => Promise<{ ok: boolean; text: string }>;
      feedConnect: (url?: string) => Promise<{ ok: true; url: string; text: string } | { ok: false; reason: "no_link" | "bad_feed"; text?: string }>;
      forecast: (q: { course: string; letter: string; exam?: string; portal?: string; fresh?: boolean }) => Promise<{ ok: boolean; text: string }>;
      finalWeight: (course: string, weight: number) => Promise<boolean>;
      gradeScore: (q: { course: string; name: string; earned: number; possible?: number }) => Promise<{ ok: boolean; text: string }>;
      gradeNow: (course: string, portal?: string) => Promise<{ ok: boolean; text: string; signin?: boolean }>;
      startupCheck: (portal?: string) => Promise<{ problems: { kind: string; text: string }[] }>;
      d2lCheck: (portal: string) => Promise<{ ok: boolean; signin: boolean; text: string; via?: "chrome" | "milo"; chrome: boolean }>;
      d2lOpenChrome: (url: string) => Promise<boolean>;
      classesSync: (portal: string) => Promise<{ ok: boolean; changed: boolean; added?: string[]; renamed?: { from: string; to: string }[]; names?: string[]; /** how many the school lists, when that is more than are kept */ more?: number; text?: string }>;
      home: {
        open: () => Promise<void>;
        route: (text: string) => void;
        action: (a: { kind: "mic_off" } | /** the school's own sign-in page, on the right of the screen (the first five minutes) */ { kind: "school"; on: boolean; url?: string } | /** Milo comes out onto the screen, with his card, or goes back in */ { kind: "come_out"; on: boolean } | /** Stop him: everything he is doing */ { kind: "stop" } | /** Home is drawn and listening / it went where Milo sent it (src/renderer/aevosGo.ts) */ { kind: "ready" } | { kind: "went"; id: number } | /** Snap and Solve was pressed on this class's page: what he solves next can be saved there */ { kind: "snap_for"; id: string; name: string } | { kind: "where"; here: boolean; front: boolean; reads: boolean; out: boolean; rec: boolean; open: boolean; /** where they are in it (src/renderer/landing.ts) */ at?: unknown } | /** what a screen was told to do is over */ { kind: "screen_done"; id: number; ok: boolean; say: string } | /** something from the Library, in the small app it was made with */ { kind: "open_item"; id: string } | { kind: "together" | "do" | "do_submit" | "teach"; item: { title: string; course: string; due: string; /** what D2L says it is */ kind?: string } } | { kind: "study_today"; classId: string; size?: number } | { kind: "study_lesson"; id: string; over?: boolean } | { kind: "study_lesson"; classId: string; topic: string }) => void;
        talk: () => void;
        grades: (portal: string, fresh?: boolean) => Promise<{ name: string; grade: number | null }[]>;
        onEcho: (fn: (e: { kind: string; payload: unknown }) => void) => () => void;
        onD2lState: (fn: (s: { ok: boolean }) => void) => () => void;
        echo: (kind: string, payload: unknown) => void;
        onRouteText: (fn: (text: string) => void) => () => void;
        /** (classId and size: with "study_today"; id and over, or classId and topic: with "study_lesson". Those have no item.) */
        onAction: (fn: (a: { kind: string; item: { title: string; course: string; due: string }; classId?: string; size?: number; id?: string; over?: boolean; topic?: string }) => void) => () => void;
      };
      lecture: {
        start: (said: string, confirmed?: boolean) => Promise<{ id: string; course: string; startedAt: number; blocked?: "class" | "paused" | "ask"; classId?: string | null }>;
        allow: (classId: string | null, allowed: boolean) => Promise<boolean>;
        discard: () => Promise<{ ok: boolean; course: string; remembered: boolean }>;
        chunk: (id: string, n: number, wav: ArrayBuffer) => Promise<boolean>;
        stop: () => Promise<{ ok: boolean; text: string; lectureId?: string; needsClass?: boolean; noteId?: string; minutes?: string; title?: string; flashcards?: number; alerts?: number }>;
        now: () => Promise<{ id: string; course: string; startedAt: number; chunks: number } | null>;
        file: (lectureId: string, said: string) => Promise<string | null>;
      };
      paper: (request: string, name?: string) => Promise<{ ok: boolean; text: string; url?: string; link?: string; linkLabel?: string; needTopic?: boolean; connect?: boolean }>;
      paperStop: () => Promise<boolean>;
      suggest: (said: string) => Promise<{ ok: true; seen: string; options: { label: string; say: string }[]; homework?: boolean; problem?: string; parts?: { label: string; starts: string }[] } | { ok: false; text: string }>;
      preflight: () => Promise<
        | { ok: true; requirements_seen: boolean; items: { status: "confirmed" | "possible" | "unknown"; text: string; quote: string; source: "rubric" | "screen" | "none" }[]; summary: string; rubricFrom: "clipboard" | null }
        | { ok: false; text: string }
      >;
      rules: {
        get: () => Promise<MiloRules>;
        set: (q: { classId: string; course: string; on: boolean; portal: string; fromScreen?: boolean }) => Promise<{ ok: boolean; text?: string; rules?: MiloRules }>;
        level: (classId: string, level: MiloRuleLevel) => Promise<MiloRules>;
        check: (act: "plan" | "study" | "check" | "write" | "fill", said: string) => Promise<{ ok: boolean; text?: string }>;
      };
      d2lOpenClass: (portal: string, course: string, page: string) => Promise<{ ok: boolean; text: string; url?: string }>;
      setContext: (c: { portal?: string; classes?: { name: string; grade: number | null }[]; /** their word on the quiz in front (testWord.ts) */ testWord?: "ok" | "no" | "over" }) => void;
      checkup: (portal?: string) => Promise<MiloCheckItem[]>;
      areaSet: (box: MiloRect | null) => Promise<{ ok: boolean }>;
      onAreaFlash: (fn: (a: { box: MiloRect; label?: string }) => void) => () => void;
      onAreaCleared: (fn: () => void) => () => void;
      onTargetAsk: (fn: (a: { question: string; options: { label: string; box: MiloRect }[]; redo: string }) => void) => () => void;
      onPickArea: (fn: () => void) => () => void;
      checkupFix: (kind: string) => Promise<{ ok: boolean; text: string }>;
      onBack: (fn: (awayMs: number) => void) => () => void;
      openDropped: (what: { path?: string; url?: string }) => Promise<{ ok: boolean; text?: string }>;
      pathForFile: (f: File) => string;
      week: {
        busy: () => Promise<{ ok: boolean; events: { title: string; start: number; end: number }[]; text?: string }>;
        apply: (blocks: { title: string; course: string; start: number; end: number }[]) => Promise<{ ok: boolean; added: number; failed: number; text: string }>;
      };
      paperEdit: (ask: string, docId?: string, portal?: string) => Promise<MiloPaperResult>;
      paperEditText: (ask: string, text: string, title?: string, portal?: string) => Promise<MiloPaperResult>;
      paperEditFile: (file: string, ask: string, portal?: string) => Promise<MiloPaperResult>;
      paperPreview: (id: string, rejected: number[]) => Promise<{ rows: MiloPaperRow[]; wordsAfter: number } | null>;
      paperApply: (id: string, rejected: number[]) => Promise<{ ok: true; n: number; missed: number; actId: string } | { ok: false; text: string }>;
      paperExport: (id: string, rejected: number[], to: "google" | "word" | "copy") => Promise<{ ok: boolean; text: string; url?: string; file?: string }>;
      onPaperRows: (cb: (p: { rows: MiloPaperRow[]; n: number }) => void) => () => void;
      onPaperOpen: (cb: (p: { title: string; rows: MiloPaperRow[]; source: string }) => void) => () => void;
      paperUndo: (docId: string, edits: MiloEdit[]) => Promise<{ ok: boolean; undone: number }>;
      paperCite: (ask: string) => Promise<MiloCiteResult>;
      citePage: (ask: string) => Promise<{ ok: true; line: string; style: "MLA" | "APA" } | { ok: false; text: string }>;
      discussionDraft: (q: { portal: string; ask: string; change?: string; previous?: MiloDraft; name?: string }) => Promise<MiloDraftResult>;
      discussionClose: () => Promise<void>;
      discussionPost: (q: { subject: string; body: string; replies: { parentId: number; to: string; body: string }[] }) => Promise<{ ok: boolean; posted?: number; url?: string; pasted?: boolean; text?: string; verified?: boolean; failed?: string[] }>;
      readThis: (q: { path?: string; ask: string; portal?: string }) => Promise<MiloReadResult>;
      onWritingLive: (fn: (p: { stage: string; text: string; i?: number; n?: number }) => void) => () => void;
      onAssignProgress: (fn: (p: MiloAssignProgress) => void) => () => void;
      onPaperProgress: (fn: (p: { stage: string; text: string; url?: string; step?: number; of?: number; /** what is being made, when it isn't a paper */ what?: string; /** the chat says how it ended */ quiet?: true }) => void) => () => void;
      d2lFeedUrl: (portal: string) => Promise<string | null>;
      d2lSubscribeUrl: (portal: string) => Promise<string | null>;
      d2lCourses: (portal: string) => Promise<{ ok: true; courses: { name: string; short: string }[] } | { ok: false; signin: boolean; text: string }>;
      accountEnsure: () => Promise<boolean>;
      /** `closing`: quizzes that only say when they close (kind "closes", attempts read), never in `items`. */
      d2lDue: (portal: string, opts?: { quick?: boolean; brief?: boolean }) => Promise<{ ok: true; items: MiloDueItem[]; covers?: MiloDueCovers; pending?: number; closing?: MiloDueItem[] } | { ok: false; signin: boolean; text: string; timeout?: true }>;
      /** "Checking D2L…" from a quick (spoken) due read still going after a moment. Returns an unsubscribe. */
      onD2lDueProgress: (fn: (t: string) => void) => () => void;
      /** The full due list, once the status reads a quick read answered without are over. Returns an unsubscribe. */
      onD2lDueLater?: (fn: (r: { items: MiloDueItem[]; covers?: MiloDueCovers; pending?: number; closing?: MiloDueItem[] }) => void) => () => void;
      syllabus: (course: string) => Promise<{ ok: boolean; text: string }>;
      exam: (q: { course: string; kind?: string; extra?: string }) => Promise<{ ok: true; topic: string; questions: { q: string; choices: string[]; correct: number; explain: string }[] } | { ok: false; text: string }>;
      classesAsk: (q: { ask: string; portal: string; fresh?: boolean }) => Promise<MiloClassesResult>;
      quizPrep: (q: { portal: string; course?: string; quiz?: string }) => Promise<{ ok: true; topic: string; questions: { q: string; choices: string[]; correct: number; explain: string }[]; course: string; quiz: string; used: string[] } | { ok: false; text: string; signin?: boolean }>;
      google: {
        status: () => Promise<{ ready: boolean; connected: boolean; email: string | null }>;
        connect: () => Promise<{ ok: boolean; text: string }>;
        calendar: (days: number, range: string) => Promise<GoogleReply>;
        mail: () => Promise<GoogleReply>;
        doc: (title: string, text?: string) => Promise<GoogleReply>;
        draft: (request: string) => Promise<GoogleReply & { draftId?: string; to?: string; subject?: string; needAddress?: string }>;
        send: (draftId: string) => Promise<GoogleReply>;
        eventParse: (request: string) => Promise<GoogleReply & { ev?: { title: string; start: string; end?: string; where?: string } }>;
        eventAdd: (ev: { title: string; start: string; end?: string; where?: string }) => Promise<GoogleReply>;
      };
      usage: () => Promise<{ calls: number; cost: number; smart: number; fast: number; images: number; soft: number; hard: number; /** this month, as the server counts it; not there on an older server */ month?: import("../main/monthWords").Month }>;
      jobStart: (goal: string, opts?: { approved?: boolean }) => Promise<MiloJob>;
      jobResume: (approve?: boolean) => Promise<MiloJob | null>;
      jobStop: () => Promise<void>;
      jobLast: () => Promise<MiloJob | null>;
      jobIs: (text: string) => Promise<boolean>;
      onJob: (cb: (job: MiloJob) => void) => () => void;
      feedback: (message: string, kind?: string) => Promise<{ ok: boolean; text: string }>;
      onOpenFeedback: (cb: () => void) => () => void;
      /** "Milo got this wrong" (src/main/wrongReport.ts): consent once, then only the flagged exchange, masked. */
      wrongReport: {
        consent: (yes?: boolean) => Promise<{ consented: boolean; text: string[]; version: string }>;
        send: (input: MiloWrongInput) => Promise<{ ok: boolean; needConsent?: boolean; text: string; id?: string }>;
        list: () => Promise<{ ok: boolean; reports: MiloWrongSent[]; text?: string }>;
        remove: (id: string) => Promise<{ ok: boolean; text: string }>;
      };
      /** what Milo knows about one class, read from this Mac (src/main/classMemory.ts) */
      classAbout: (id: string) => Promise<import("../main/classMemory").ClassMemory | null>;
      /** Write Like Me: everything stays in one file on this Mac; the recorded answers are never kept */
      /** Friends (src/main/friendsIpc.ts) */
      friends: <T = object>(a: { do: "practice" | "list" | "create" | "invite" | "preview" | "join" | "let_in" | "room" | "say" | "milo" | "board" | "answer" | "take" | "piece" | "make" | "about_me" | "mark" | "again" | "mine" | "share" | "peek" | "keep" | "learned" | "recap" | "screens" | "screen" | "file_read" | "file_put" | "file_ask" | "file_drop" | "file_make" | "file_change" | "file_undo" | "file_words" | "file_save" | "file_open" | "file_google" | "file_find" | "file_here" | "file_get" | "file_look" | "file_class" | "leave" | "close" } & Record<string, unknown>) => Promise<import("../main/friends").Out<T>>;
      ownVoice: {
        ask: <T = { state: import("../main/ownVoice").VoiceState; problems: { name: string; why: string }[] }>(a: { do: "ears" | "get" | "files" | "paste" | "talk" | "remove" | "set" | "forget" | "learn" | "rewrite"; id?: string; text?: string; title?: string; card?: string[]; on?: boolean }) => Promise<T>;
        hear: (wav: ArrayBuffer) => Promise<import("../main/ownVoiceIpc").Heard>;
      };
      /** the homework Milo brought home (src/main/work.ts): saved on this Mac, and in the student's account (src/main/workSync.ts) */
      /** "Delete my account", with the words they typed. */
      accountDelete: (words: string) => Promise<{ ok: boolean; text: string }>;
      /** The student's iPhone (src/main/phoneIpc.ts): the code, what it sent, how it goes. */
      phone: (a: { do: "said" | "connect" | "cancel" | "off" | "take" } | { do: "ready"; id: string; ok: true | string } | { do: "say"; id: string; says: import("../main/phoneJobs").SaysBody; onScreen: boolean } | { do: "stop"; id: string }) => Promise<{ said: import("../main/phoneLink").PhoneSaid; start?: { id: string; body: import("../main/phoneJobs").StartBody } }>;
      onPhone: (cb: (a: { do: "start" } | { do: "now"; said: import("../main/phoneLink").PhoneSaid } | { do: "answer"; id: string; to: string; text: string } | { do: "stop"; id: string } | { do: "hold"; id: string; text: string }) => void) => () => void;
      /** What is due besides what the school says: typed dates, ticks, and what another Mac read (src/main/dueStore.ts). */
      due: {
        do: (a: { do: "list" } | { do: "add"; typed: { title: string; classId: string | null; due: string; allDay: boolean; kind?: string } } | { do: "edit"; id: string; typed: { title?: string; classId?: string | null; due?: string; allDay?: boolean } } | { do: "drop"; id: string } | { do: "tick"; key: string; done: boolean }) => Promise<{ ok: boolean; said: import("../main/dueStore").DueSaid }>;
        onChange: (cb: () => void) => () => void;
      };
      work: {
        list: () => Promise<import("../main/work").WorkItem[]>;
        save: (w: { lines: { label: string; answer: string; filled: boolean }[]; check: string[]; said: string; whole: boolean } | { solved: true; lines: import("../main/work").WorkLine[]; said: string; title: string; course: string; classId: string | null }) => Promise<string | boolean>;
        remove: (id: string) => Promise<boolean>;
        onChange: (cb: () => void) => () => void;
      };
      activity: {
        list: () => Promise<MiloActivity[]>;
        undo: (id: string) => Promise<{ ok: boolean; text: string }>;
        undoLast: () => Promise<{ ok: boolean; text: string }>;
        say: (since?: number) => Promise<string>;
        onChange: (cb: () => void) => () => void;
        onOpen: (cb: () => void) => () => void;
      };
      updateInstall: () => Promise<void>;
      onUpdateReady: (cb: (version: string, refused: string) => void) => () => void;
      syncExchange: {
        (kind: "gameplan", rows: { id: string; updated: number; deleted?: boolean; data?: unknown }[]): Promise<{ id: string; updated: number; deleted?: boolean; data?: unknown }[] | null>;
        /** the student's chats and their account (src/main/chatSync.ts) */
        (kind: "chat", ask: import("../main/chatSync").ChatAsk): Promise<import("../main/chatSync").ChatSay | null>;
      };
      onSyncNow: (cb: (changed: string[]) => void) => () => void;
      permAsk: (kind: "mic" | "screen" | "hands" | "automation") => Promise<boolean>;
      relaunch: () => Promise<void>;
      accountVerify: (email: string, code: string) => Promise<{ ok: boolean; text: string }>;
      accountSignOut: () => Promise<{ signedIn: boolean; email: string; guest?: boolean; again?: string; restarting?: true; others?: true }>;
      memories: () => Promise<string[]>;
      prefs: {
        get: () => Promise<MiloPrefs>;
        set: (p: Partial<MiloPrefs>) => Promise<MiloPrefs>;
        onChange?: (cb: (p: MiloPrefs) => void) => () => void;
      };
      googleDisconnect: () => Promise<{ ready: boolean; connected: boolean; email: string | null }>;
      pause: {
        get: () => Promise<MiloPause>;
        set: (on: boolean, minutes?: number) => Promise<MiloPause>;
        onChange: (cb: (s: MiloPause) => void) => () => void;
      };
      remember: (fact: string) => Promise<boolean>;
      onAccountChange: (cb: () => void) => () => void;
      focusStart: (minutes: number) => Promise<{ focus: number; rest: number }[]>;
      focusStop: () => Promise<boolean>;
      focusAllow: (label: string) => Promise<boolean>;
      focusBack: () => Promise<string | null>;
      focusSave: (s: {
        topic?: string;
        plannedMinutes: number;
        focusedSeconds: number;
        slips: number;
        longestStreakSeconds: number;
        completed: boolean;
        startedAt: string;
      }) => Promise<boolean>;
      onFocusState: (cb: (s: MiloFocusState) => void) => () => void;
      forgetAll: () => Promise<boolean>;
      reportError: (err: { name?: string; message?: string; stack?: string }) => void;
      task: (task: string) => Promise<{ ok: true; status: "done" | "ask" | "stopped" | "quick" | "blocked"; text: string; rest?: string | null; did?: string[]; unsure?: boolean; replayed?: boolean; theirs?: boolean } | Err>;
      stopTask: () => void;
      handsAccess: () => Promise<boolean>;
      onTaskStep: (cb: (step: { say: string; action: string; point?: { x: number; y: number } | null }) => void) => () => void;
      research: (q: string, history?: { q: string; a: string }[], how?: { report?: boolean; chrome?: boolean; course?: string }) => Promise<boolean>;
      stopResearch: () => void;
      openUrl: (url: string) => void;
      onResearch: (cb: (ev: ResearchEvent) => void) => () => void;
      sweepPlan: (skip: string[], extra?: string, name?: string, opts?: { run: string; show: boolean; /** all of it at once: its file, or these screens; true = keep sharp pictures */ whole?: "file" | number[] | true }) => Promise<{ ok: true; items: SweepItem[]; more: boolean; next?: { x: number; y: number }; area?: MiloRect; /** the number of its picture */ look?: number; /** the window he is working in */ window?: MiloBox; /** the whole homework, listed (homeworkRun.ts) */ whole?: import("../main/homeworkRun").Listed; /** no room to go on: these still go in (sweepCore.ts) */ short?: string } | (Err & { /** no room for all of it: how many would fit, and the words when some is done already */ fits?: number; rest?: string; /** no such homework */ none?: boolean; /** `text` is for the student: he goes no other way */ ask?: boolean })>;
      /** Showing answers (readThrough.ts): move the page and keep a picture, read a kept one, let one go (no number: all). */
      sweepStep: (to: "up" | "down" | "back" | "next", at?: unknown, area?: unknown) => Promise<{ ok: true; look: number; ended: boolean; travelled: number; nothingNew: boolean; home?: boolean; blank?: boolean } | Err>;
      sweepRead: (look: number, extra?: string, name?: string) => Promise<{ ok: true; items: SweepItem[]; more: boolean; next?: { x: number; y: number }; area?: MiloRect } | (Err & { busy?: boolean; limit?: boolean; dead?: boolean })>;
      sweepDrop: (look?: number, /** a run that is over: how it went (nothing: stopped) */ how?: "done" | "failed") => void;
      /** The answer tags follow these questions (their boxes in the picture the AI read). None: nothing is followed any more. */
      tagsSet: (boxes: MiloBox[]) => Promise<{ ok: boolean }>;
      scrollTop: () => Promise<{ ok: true } | Err>;
      sweepFill: (item: SweepItem, opts?: { next?: boolean }) => Promise<{ ok: true } | Err>;
      studySection: (want: { name: string } | { after: string } | { before: string }, request: string, known: string[]) => Promise<{ ok: true; section: string; next: string | null; prev: string | null; headings: string[]; notes: string; box: MiloBox; lesson: MiloLesson } | { ok: false; why: string; headings: string[] }>;
      studyStop: () => Promise<void>;
      /** `once`: one scroll whatever it did (without it, a page that did not move is scrolled once more, longer) */
      scrollPage: (area?: MiloRect, up?: boolean, once?: boolean) => Promise<{ ok: true; moved?: boolean } | Err>;
      build: (req: string) => Promise<boolean>;
      stopBuild: () => void;
      onBuild: (cb: (ev: { type: "code"; delta: string } | { type: "done"; title: string; html: string } | { type: "error"; text: string }) => void) => () => void;
      watchCheck: (force?: boolean) => Promise<{ ok: true; changed: boolean; mistake?: boolean; box?: MiloBox | null; hint?: string } | Err>;
      watchReset: () => void;
      quiz: (focus: string) => Promise<{ ok: true; topic: string; questions: QuizQ[] } | Err>;
      brief: (dataUrl: string, pageText?: string) => Promise<
        | { ok: true; data: { signed_in: boolean; items: { title: string; course: string; due: string; urgent: boolean; due_iso?: string; kind?: string }[]; spoken: string } }
        | Err
      >;
      copy: (text: string) => Promise<boolean>;
      onSummon: (cb: () => void) => () => void;
      onTeachScreen: (cb: () => void) => () => void;
      onTalk: (cb: () => void) => () => void;
      setCharacter: (desc: string) => void;
      setName: (name: string) => void;
      quit: () => void;
    };
  }
}

