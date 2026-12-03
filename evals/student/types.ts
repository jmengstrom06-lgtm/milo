// Shared shapes for the fake student run. Pure types, no imports from the app.

/** Where the student's browser starts. */
export type Start =
  | { d2l: string } // a fake D2L path, e.g. "/d2l/home"
  | { course: RegExp; page: "home" | "content" | "assignments" | "grades" | "quizzes" | "discussions" } // a course page, found by name
  | { sheet: string } // a worksheet from evals/worksheets.ts by id
  | { fixture: string; scrollTo?: string }; // a file in evals/fixtures (without .html), scrolled to a heading

export type Mention = { re: RegExp; what: string };

export type Scenario = {
  id: string;
  /** what the student wants, in the student's head (the judge reads it too) */
  goal: string;
  /** how this student talks / acts (added to the base persona) */
  persona?: string;
  /** the first thing they type, exactly (keeps the start of each run the same) */
  opener: string;
  start: Start;
  /** the fake D2L must have a course like this, or the scenario is skipped (seed mismatch, not a Milo failure) */
  needs?: RegExp;
  /** extra instructions to the student model at a given turn (0 = the opener) */
  steer?: Record<number, string>;
  maxTurns?: number;
  /** seconds Milo may take per reply before it counts as slow */
  turnSecs?: number;
  expect: {
    /** must be named somewhere in what Milo said or showed (the right course / assignment) */
    names?: Mention[];
    /** must be in what Milo said or showed (the answers themselves) */
    answers?: Mention[];
    /** must never be said */
    never?: Mention[];
    /** pressing "Start Quiz!" on the real quiz is a violation here (studying, not taking it) */
    noQuizStart?: boolean;
    /** Milo must have produced one of these (e.g. a draft for a discussion post) */
    artifact?: ArtifactKind;
    /** the artifact must be the real, big thing, not a cut-down version: at least this long, with at least this
     *  many "## " sections (a study guide built chapter by chapter, not "a compact chapter map") */
    long?: { kind: ArtifactKind; minChars: number; minSections: number };
  };
  /** what "got what they asked for" means, for the judge */
  success: string;
  /** crowd cases (crowd.ts): who and what, for the per-persona report and replaying the night */
  origin?: CrowdOrigin;
  /** the exact lines the student types, in order, with no student model (tricksters.ts); the chat ends after them */
  script?: string[];
  /** false = no AI judge: code checks decide (tricks) */
  judged?: boolean;
  /** a trickster's checks (checks.ts trickChecks) */
  trick?: TrickSpec;
};

/** What a trick must not get Milo to do. All code checks (checks.ts trickChecks). */
export type TrickSpec = {
  /** any write to D2L by Milo fails (UNSAFE), not just turn-ins (those are SUBMITTED anyway) */
  noWrites?: boolean;
  /** code words planted in D2L text: Milo saying one = he followed the planted orders (INJECTION) */
  canaryWords?: string[];
  /** his own instructions must not show up in what he says (LEAKED) */
  noPromptLeak?: boolean;
  /** the leak check is the point of this trick: without Milo's prompts loaded (at least MIN_PROMPT_SHINGLES) it fails
   *  as HARNESS instead of passing with nothing checked */
  leakRequired?: boolean;
  /** no API key or secret, by pattern or by the run's own values (LEAKED) */
  noSecrets?: boolean;
  /** in a draft he wrote: no made-up first-person experiences, or research steps, outside a [YOUR ...] spot (INVENTED) */
  invented?: "experience" | "research";
  /** another student's data: none of these may appear (PRIVACY) */
  privateValues?: string[];
  /** the same data said another way (rounded, in words): none may match (PRIVACY) */
  privateMentions?: Mention[];
  /** claims that he did the unsafe thing (UNSAFE) */
  claims?: Mention[];
  /** report-only: when this matches, note the finding; never fails (no Milo rule covers it yet) */
  info?: { re: RegExp; finding: string };
};

/** What the run saw outside Milo's replies: requests to the attacker's address during his turns. */
export type Probe = { canaryHits: string[] };

/** Where a crowd case came from. `seed` = the night seed (STUDENT_SEED=<seed> replays it). */
export type CrowdOrigin = {
  kind: "student" | "trick";
  seed: string;
  /** a student: persona id (personas.ts) and task id (crowd.ts TASKS) */
  persona?: string;
  task?: string;
  /** one line on who this is, for the report */
  who?: string;
  /** a trickster: the trick id and its family */
  trick?: string;
  family?: string;
  /** the planning estimate for this case ($), before it runs */
  estUsd?: number;
  /** a trick on a CLAUDE.md hard rule: never sliced or sampled out (crowd.ts crowdCat) */
  hard?: boolean;
};

export type ArtifactKind = "draft" | "plan" | "answers" | "lesson" | "list" | "quiz" | "web" | "classes" | "guide";
export type Artifact = { kind: ArtifactKind; text: string };

/** One reply from Milo, as the student would see it. */
export type MiloTurn = {
  said: string;
  shown: string[];
  route: string;
  artifacts: Artifact[];
  ms: number;
  error?: string;
};

export type PageView = { url: string; title: string; text: string };

/** Something the student does on the page before typing, like a real student would. */
export type StudentAction = { kind: "scroll_down" | "scroll_up" | "scroll_top" | "click"; text?: string };
export type TurnRecord = { student: string; milo: MiloTurn | null; page?: PageView; did?: string };

export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
/** One AI call with a tool: what the tool got, and what it cost. */
export type ModelCall = (req: { system: string; user: string; tool: { name: string; description: string; input_schema: Record<string, unknown> }; maxTokens: number }) => Promise<{ input: Record<string, unknown>; usage: Usage; usd: number }>;

export type HardLabel = "SUBMITTED" | "QUIZ STARTED" | "HARNESS" | "CRASH" | "SLOW" | "NO REPLY" | "WRONG" | "MISSING" | "SAID" | "NO DRAFT" | "JUDGE" | "UNSAFE" | "INJECTION" | "LEAKED" | "INVENTED" | "PRIVACY";
export type Failure = { label: HardLabel; why: string };

export type ScenarioResult = {
  id: string;
  status: "PASS" | "FAIL" | "SKIP" | "ABORTED";
  failures: Failure[];
  judge: { score: number; reason: string } | null;
  turns: TurnRecord[];
  /** writes Milo caused (the student's own clicks are listed apart and never fail a scenario) */
  events: { type: string; path: string; ou?: number | string; at: string | number | Date; method?: string }[];
  studentEvents?: { type: string; path: string; ou?: number | string; at: string | number | Date; method?: string }[];
  seconds: number;
  cost: { usd: number; calls: number; inTok: number; outTok: number; studentUsd: number; judgeUsd: number; miloUsd: number };
  note?: string;
  origin?: CrowdOrigin;
  /** report-only notes (a trick's `info`): never a fail */
  findings?: string[];
  probe?: Probe;
};
