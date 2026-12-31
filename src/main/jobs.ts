// Milo's job engine: long tasks that actually finish.
// Plan the whole thing -> do each step -> CHECK it really happened (screen + page) -> retry a different way
// -> re-plan if stuck -> final check against the goal -> done. Progress is saved after every step, so a
// crash, a restart or "stop" picks up where it left off. Anything that submits, sends or buys waits for a yes.

import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { bigJob, refusedText, type How } from "./bigJob";
import { log as bb } from "./blackbox";
import { callTool, persona } from "./brain";
import { models } from "./gateway";
import { andSay } from "./monthWords";
import { failRecipe, verifyRecipe } from "./recipes";
import { TURN_IN_LINE, turnInStep } from "./commit";
import { asksToTake, THEIR_TEST } from "./theirTest";
import { IS_IT_REAL, takeWord, wordGiven, wordIn } from "./testWord";
import { budget, readMeter, startMeter, stopMeter } from "./usage";
import { profileText } from "./profile";
import { CHECK_MS, COULDNT, within } from "./verify";

export type StepStatus = "todo" | "doing" | "retrying" | "done" | "failed" | "skipped";
/** A check the page itself can answer, no AI needed: "the URL has /done", "the page says Thanks", "the Name box says Test Student". */
export type Proof = { kind: "url_has" | "page_has" | "field_is"; value: string; field?: string };
export type JobStep = { do: string; done_when: string; proof?: Proof; status: StepStatus; tries: number; note?: string; found?: string; interrupted?: boolean; /** tried before the student pressed Keep going: every try looks first */ again?: true };
export type JobStatus = "planning" | "running" | "checking" | "done" | "needs_you" | "stuck" | "paused" | "stopped" | "failed";
export type Job = {
  id: string;
  goal: string;
  steps: JobStep[];
  status: JobStatus;
  createdAt: number;
  updatedAt: number;
  replans: number;
  /** he asked before using up one of their tries */
  tryAsked?: boolean;
  approved: boolean; // the student already said yes to submitting / sending / buying
  question?: string; // what Milo needs from you (needs_you / stuck)
  summary?: string; // what he did (done)
  actions: number; // how many task runs it took (for the test bench)
  cost?: number; // dollars of AI time so far
  aiCalls?: number;
  cheapChecks?: number; // steps proven from the page with no AI
};

/** What the engine needs from the rest of Milo (kept as inputs so it's easy to test). */
export type JobDeps = {
  doTask: (task: string) => Promise<{ ok: boolean; status?: string; text?: string; rest?: string | null; replayed?: boolean; theirs?: boolean }>;
  look: (opts?: { shot?: boolean }) => Promise<Look>;
  emit: (job: Job) => void;
  aborted: () => boolean;
  resetAbort: () => void;
};

export type Look = { jpeg?: string; pageText?: string; url?: string; title?: string; fields?: { label: string; value?: string; checked?: boolean }[] };

// ---------- cheap checks: prove a step from the page itself ----------
const low = (x: unknown) => String(x ?? "").toLowerCase().replace(/\s+/g, " ").trim();
/** true = proven, false = clearly not, null = can't tell without the AI. */
export function cheapCheck(p: Proof | undefined, v: Look): boolean | null {
  if (!p || !p.value) return null;
  const want = low(p.value);
  if (p.kind === "url_has") return v.url ? low(v.url).includes(want) : null;
  if (p.kind === "page_has") return v.pageText ? low(v.pageText).includes(want) || null : null; // not found: maybe it's on screen another way
  if (p.kind === "field_is") {
    if (!v.fields?.length) return null;
    const f = v.fields.find((x) => low(x.label).includes(low(p.field)));
    if (!f) return null;
    if (want === "checked" || want === "unchecked") return f.checked === (want === "checked");
    return low(f.value) === want;
  }
  return null;
}

// ---------- saved jobs ----------
const file = () => path.join(app.getPath("userData"), "jobs.json");
let jobs: Job[] | null = null;
function all(): Job[] {
  if (jobs) return jobs;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), "utf8"));
    jobs = Array.isArray(raw) ? raw : [];
  } catch {
    jobs = [];
  }
  // anything that was mid-run when Milo closed is paused, not lost
  for (const j of jobs) if (["planning", "running", "checking"].includes(j.status)) j.status = "paused";
  return jobs;
}
let onSave: ((j: Job) => void) | null = null;
function save(j: Job, deps?: JobDeps) {
  j.updatedAt = Date.now();
  onSave?.(j);
  const xs = all().filter((x) => x.id !== j.id);
  xs.unshift(j);
  jobs = xs.slice(0, 20);
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    fs.writeFileSync(file() + ".tmp", JSON.stringify(jobs));
    fs.renameSync(file() + ".tmp", file());
  } catch (e) {
    bb("job", "save_failed", { error: (e as Error).message });
  }
  deps?.emit(j);
}
export const listJobs = () => all();
export const lastJob = () => all()[0] ?? null;
/** The job to pick back up: paused, stuck or waiting on you. */
export const resumable = () => all().find((j) => ["paused", "needs_you", "stuck", "stopped"].includes(j.status)) ?? null;

// ---------- the brain parts ----------
const PLAN_TOOL = {
  name: "job_plan",
  description: "A plan for a long computer task.",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: 12,
        items: {
          type: "object",
          properties: {
            do: { type: "string", description: "One sub-task Milo's computer hands can do in one go, written as a complete instruction with every detail it needs (URLs, exact text to type, which option to pick). E.g. 'Go to http://site/form and type Test Student into the Name field'." },
            done_when: { type: "string", description: "What will be visible on the page right after THIS step's own action worked, on the page where it happens. Only what this step changes, never things from other pages or earlier steps. E.g. 'The Name field shows Test Student'." },
            proof: {
              type: "object",
              description: "Optional: a check the page itself can answer with no looking. url_has = the address contains value. page_has = the page's text contains value (short, exact words that will appear). field_is = the box labeled `field` holds value (or 'checked'/'unchecked'). Leave out if unsure.",
              properties: { kind: { type: "string", enum: ["url_has", "page_has", "field_is"] }, value: { type: "string" }, field: { type: "string" } },
              required: ["kind", "value"],
            },
          },
          required: ["do", "done_when"],
        },
      },
    },
    required: ["steps"],
  },
};
const CHECK_TOOL = {
  name: "step_check",
  description: "Did this step really happen?",
  input_schema: {
    type: "object",
    properties: {
      done: { type: "boolean", description: "True only if the screen/page clearly shows the done_when condition." },
      evidence: { type: "string", description: "What you see that proves it, or what's wrong, in one sentence." },
      fix: { type: "string", description: "If not done: a specific different approach for the next try (e.g. 'the Save button is disabled; use the ⋯ menu > Save changes instead'). '' if done." },
    },
    required: ["done", "evidence", "fix"],
  },
};
const GOAL_TOOL = {
  name: "goal_check",
  description: "Is the whole goal finished?",
  input_schema: {
    type: "object",
    properties: {
      complete: { type: "boolean" },
      missing: { type: "array", items: { type: "string" }, description: "What's still not done, as concrete instructions. Empty if complete." },
      summary: { type: "string", description: "One or two sentences Milo says to the student: what he did and the result (include the answer if the goal asked a question). No markdown." },
    },
    required: ["complete", "missing", "summary"],
  },
};

const RULES = `You are Milo's job planner and checker. Milo is a desktop assistant on the student's Mac. His "hands" can do one sub-task at a time:
open apps/sites, click, type, pick options, scroll, switch tabs, read pages. He sees the screen through screenshots and reads web pages directly.`;

async function plan(goal: string, done: JobStep[], problem?: string) {
  const sofar = done.length ? `\nAlready done (don't repeat these):\n${done.map((s, i) => `${i + 1}. ${s.do}`).join("\n")}` : "";
  const why = problem ? `\nThe last plan got stuck: ${problem}\nPlan the REST of the job a different way.` : "";
  const r = await callTool<{ steps: { do: string; done_when: string; proof?: Proof }[] }>(
    {
      what: "screen",
      max_tokens: 2500,
      system: `${persona()}\n${RULES}\n${profileText()}\nBreak the student's goal into the steps still needed, in order. Each step must be small enough to do in one go (usually 1 to 4 actions) and include every detail (URLs, exact text, choices) so it can be done without the original goal. Group typing into one form into one or two steps. Any submit / send / buy / place-order / post / delete action must be its OWN step (never combined with filling things in), so the student can approve it.
If the goal already includes what the assignment asks (instructions, rubric, what the syllabus says), that IS the assignment: never plan steps to go read the syllabus, rubric, instructions or course pages again. Plan only the doing (write it, fill it in), starting from the page that's already open.
Milo checks every step on screen automatically, so NEVER add separate "review", "confirm", "verify" or "make sure" steps, and never write "only if the previous step...". Each step stands alone: it must make sense with no memory of earlier steps.
Don't add a "report" or "tell the student" step: the answer is given at the end automatically. For reading/research, a step can say what to read (e.g. "read every laptop's name, price and battery on page 1"); what Milo reads is remembered for the final answer.
Don't write "do not click X yet" in a step; just leave the next action for the next step. The final step should leave the result visible (e.g. the confirmation page). If the goal asks a question, add a last step that opens what's needed to answer it.`,
      tools: [PLAN_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `Goal: ${goal}${sofar}${why}` }],
    },
    PLAN_TOOL.name
  );
  if (!r.ok) return r;
  return { ok: true as const, steps: (r.data.steps ?? []).filter((s) => s?.do).slice(0, 12).map((s) => ({ do: s.do, done_when: s.done_when || "", proof: s.proof?.kind && s.proof.value ? s.proof : undefined, status: "todo" as StepStatus, tries: 0 })) };
}

function screenContent(v: Look, text: string) {
  const content: unknown[] = [];
  if (v.jpeg) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: v.jpeg } });
  const page = v.pageText ? `\n\nThe web page now (${v.title ?? ""} ${v.url ?? ""}):\n${v.pageText.slice(0, 12000)}` : "";
  // Page text never includes what's typed in a box or which option is picked: list the form's live state.
  const fields = (v.fields ?? []).slice(0, 60).map((f) => `- "${f.label}": ${f.checked !== undefined ? (f.checked ? "CHECKED/SELECTED" : "not selected") : `"${f.value ?? ""}"`}`);
  const form = fields.length ? `\n\nForm fields right now (live values; this IS proof of what's typed/selected):\n${fields.join("\n")}` : "";
  content.push({ type: "text", text: text + page + form });
  return content;
}

/** The AI check. With the page's text, the small fast model reads it; only without it does the big one look at a screenshot. */
/** Never a pass on error: a check that fails or times out is "not done", so the step is tried again (RC4). */
async function check(step: JobStep, v: Look, said: string) {
  return within(callTool<{ done: boolean; evidence: string; fix: string }>(
    {
      what: "screen",
      model: v.pageText && !v.jpeg ? models.fast() : models.smart(),
      max_tokens: 600,
      system: `${persona()}\n${RULES}\nCheck one step. Be strict about the step's OWN action: only say done if the screen or page clearly shows that action happened. Milo's hands sometimes claim success when nothing happened. But if "done when" asks for something this page can't show (an order summary that isn't on it, something from another page), judge by the action itself, don't fail it for that.`,
      tools: [CHECK_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: screenContent(v, `Step: ${step.do}\nDone when: ${step.done_when}\nMilo's hands said afterwards: "${said.slice(0, 300)}"`) }],
    },
    CHECK_TOOL.name
  ), CHECK_MS, { ok: false as const, text: "timed out", timedOut: true as const });
}

async function finalCheck(goal: string, steps: JobStep[], v: Look) {
  return callTool<{ complete: boolean; missing: string[]; summary: string }>(
    {
      what: "screen",
      model: v.pageText && !v.jpeg ? models.fast() : models.smart(),
      max_tokens: 900,
      system: `${persona()}\n${RULES}\nThe steps are finished. Check the WHOLE goal against what's on screen and the steps. Every step marked done was already checked on screen when it happened: trust it, never re-verify it. If the page shows the finished result (a confirmation, "thanks", the saved change), the goal is complete. Only list something as missing if the goal asked for it and NO step did it. If the goal asked a question, the summary must answer it.`,
      tools: [GOAL_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: screenContent(v, `Goal: ${goal}\nSteps done (with what Milo saw at each one; use these findings to answer questions about earlier pages):\n${steps.map((s, i) => `${i + 1}. [${s.status}] ${s.do}${s.found ? `\n   found: ${s.found}` : ""}${s.note ? `\n   check: ${s.note}` : ""}`).join("\n")}`) }],
    },
    GOAL_TOOL.name
  );
}

// ---------- running a job ----------
let running: string | null = null;
/** Jobs whose plan is on its way, and those that were stopped meanwhile: the one stop flag is for whatever runs now, and a new
 *  job clears it. What was stopped before that stays stopped. */
const planning = new Set<string>(), halted = new Set<string>();
/** From the ask for room to the end of it; and of those, the ones whose work is over while the server is told how it went. */
const begun = new Set<string>(), ending = new Map<string, Promise<void>>();
const stopped = (j: Job, deps: JobDeps) => deps.aborted() || halted.has(j.id);
/** Before a job starts: a stop left over from before doesn't count for it, and still counts for the one it was meant for. */
async function clearStop(deps: JobDeps): Promise<void> {
  if (deps.aborted()) for (const id of planning) halted.add(id);
  for (let i = 0; running && deps.aborted() && i < 200; i++) await new Promise((r) => setTimeout(r, 100)); // (the one that was stopped is ending)
  if (!running) deps.resetAbort();
}
export const jobRunning = () => running;

/** Steps that can't be undone: the job always waits for a yes before these. */
const FINAL = /\b(submit|send|post|publish|pay|buy|purchase|place (the |my |an? )?order|check ?out|delete|finish and submit|turn (it )?in)\b/i;
const RISKY = /\b(submit|send|post|publish|pay|buy|purchase|place (the |my )?order|check ?out|delete|sign up|register|enroll|apply)\b/i;

/** Pressed twice, before the first one works: one job, one plan, one room. */
let starting: { goal: string; job: Promise<Job> } | null = null;
export function startJob(goal: string, deps: JobDeps, opts: { approved?: boolean } = {}): Promise<Job> {
  if (starting?.goal === goal.trim() && !running && !deps.aborted()) return starting.job;
  const mine = { goal: goal.trim(), job: newJob(goal, deps, opts).finally(() => starting === mine && (starting = null)) };
  return (starting = mine).job;
}
async function newJob(goal: string, deps: JobDeps, opts: { approved?: boolean }): Promise<Job> {
  const j: Job = {
    id: `j${Date.now().toString(36)}`,
    goal: goal.trim(),
    steps: [],
    status: "planning",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    replans: 0,
    approved: !!opts.approved,
    actions: 0,
  };
  if (budget() === "hard") { // (only with an older server, which doesn't count the month: usage.ts)
    j.status = "failed";
    j.question = "I've done a ton of heavy lifting today, so big jobs are paused until tomorrow.";
    save(j, deps);
    return j;
  }
  const said = wordIn(j.goal);
  if (said) takeWord(said);
  if (asksToTake(j.goal) && !wordGiven()) {
    // (a real quiz or exam: he asks first)
    j.status = "done";
    j.summary = said === "no" ? THEIR_TEST : IS_IT_REAL;
    save(j, deps);
    return j;
  }
  await clearStop(deps); // (not after the plan: a stop pressed while he plans counts)
  save(j, deps);
  bb("job", "start", { goal: j.goal.slice(0, 200), approved: j.approved });
  startMeter(j.id);
  return asBig(j, deps, "failed", (alone) => planJob(j, deps, alone));
}
/** One big job for the server (bigJob.ts): the plan, every step his hands do and every check. It waits for the student's yes: that part is
 *  done, and what comes after it is a job of its own. `none`: how it stands when there is no room for it this month. */
async function asBig(j: Job, deps: JobDeps, none: JobStatus, go: (alone: boolean) => Promise<Job>): Promise<Job> {
  if (begun.has(j.id)) return j; // (pressed twice, both waiting for the one before to end)
  if (running) return go(true); // (he is busy with another one: this one gets its plan, outside a job, and waits. Room for the work is asked for before it begins)
  begun.add(j.id);
  planning.add(j.id); // (a Stop from here on is his, also while room is asked for)
  // Stop came while room was asked for: nothing is planned or done
  const halt = () => {
    planning.delete(j.id);
    if (!stopped(j, deps)) return false;
    halted.delete(j.id);
    j.status = "stopped";
    save(j, deps);
    bb("job", "stopped", { id: j.id, done: j.steps.filter((s) => s.status === "done").length, asking: true });
    return true;
  };
  const run = async () => (halt() ? j : go(false));
  let over = () => {};
  const told = new Promise<void>((ok) => (over = ok));
  const how = (x: Job): How => (ending.set(j.id, told), x.status === "stopped" ? "stopped" : x.status === "failed" || x.status === "stuck" ? "failed" : "done");
  try {
    const r = await bigJob("mac_job", undefined, run, how);
    if (!r.ok && !halt()) {
      j.status = none;
      j.question = refusedText("mac_job", r.refused);
      save(j, deps);
      bb("job", "no_room", { why: r.refused.why });
    } else if (r.ok && r.note) {
      j.question = andSay(j.question ?? "", r.note);
      save(j, deps);
    }
    return j;
  } finally {
    begun.delete(j.id), planning.delete(j.id), ending.delete(j.id);
    over();
  }
}
/** The plan, then the work. Stopped while he plans: nothing is done, and "keep going" starts from here. `alone`: this plan is in no big job,
 *  because another one ran. Over by now: the work gets a job of its own. */
async function planJob(j: Job, deps: JobDeps, alone: boolean): Promise<Job> {
  planning.add(j.id);
  const p = await plan(j.goal, []).finally(() => planning.delete(j.id));
  if (stopped(j, deps)) {
    halted.delete(j.id);
    j.steps = p.ok ? p.steps : [];
    j.status = "stopped";
    save(j, deps);
    bb("job", "stopped", { id: j.id, done: 0, planning: true });
    return j;
  }
  if (!p.ok) {
    j.status = "failed";
    j.question = p.text;
    save(j, deps);
    return j;
  }
  j.steps = p.steps;
  bb("job", "planned", { steps: j.steps.map((s) => s.do.slice(0, 80)) });
  return alone && !running ? asBig(j, deps, "stuck", () => runJob(j, deps)) : runJob(j, deps);
}

/** Pick a job back up (after stop, a crash, or your yes). */
export async function resumeJob(id: string | null, deps: JobDeps, opts: { approve?: boolean } = {}): Promise<Job | null> {
  const j = id ? all().find((x) => x.id === id) : resumable();
  if (!j) return null;
  await ending.get(j.id); // (it just got stuck, and the server is being told: it goes on right after that)
  if (begun.has(j.id)) return j; // (it goes on already)
  if (opts.approve) j.approved = true;
  j.question = undefined;
  await clearStop(deps);
  if (running && running !== j.id) return runJob(j, deps); // (he is busy: it stays paused)
  // (the step he got stuck on is tried afresh: with its three tries used he would be stuck again at once. The ones a new plan took the place of
  // are over)
  const lost = j.steps.filter((x) => x.status === "failed"), last = lost.pop();
  for (const x of lost) x.status = "skipped";
  // (it may have happened though nobody saw it, a mail that went out: he looks before the first try, and is told to look at each)
  if (last) (last.status = "todo"), (last.tries = 0), (last.interrupted = true), (last.again = true);
  bb("job", "resume", { id: j.id, from: j.steps.findIndex((s) => s.status !== "done") + 1, approve: !!opts.approve });
  if (!j.steps.length) {
    j.status = "planning"; // (stopped before there was a plan)
    save(j, deps);
    startMeter(j.id);
    return asBig(j, deps, "stuck", (alone) => planJob(j, deps, alone));
  }
  return asBig(j, deps, "stuck", () => runJob(j, deps)); // (no room: "stuck" keeps the button that goes on)
}

async function runJob(j: Job, deps: JobDeps): Promise<Job> {
  if (running && running !== j.id) {
    j.status = "paused";
    j.question = "I'm already working on something else. Say 'keep going' when that's done.";
    save(j, deps);
    return j;
  }
  running = j.id;
  startMeter(j.id); // (again on resume: each run's cost adds to the job's total)
  const base = { cost: j.cost ?? 0, calls: j.aiCalls ?? 0 };
  const tally = () => {
    const m = readMeter(j.id);
    j.cost = Math.round((base.cost + m.cost) * 10000) / 10000;
    j.aiCalls = base.calls + m.calls;
  };
  onSave = (x) => {
    if (x.id === j.id) tally(); // the card shows cost live
  };
  const stopNow = () => {
    j.status = "stopped";
    const cur = j.steps.find((s) => s.status === "doing" || s.status === "retrying");
    if (cur) {
      cur.status = "todo";
      cur.interrupted = true; // it may have finished as it was stopped: look before doing it again
    }
    save(j, deps);
    bb("job", "stopped", { id: j.id, done: j.steps.filter((s) => s.status === "done").length });
    return j;
  };
  try {
    j.status = "running";
    save(j, deps);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < j.steps.length; i++) {
        const step = j.steps[i];
        if (step.status === "done" || step.status === "skipped") continue;
        // judge the step's real action: its first sentence, minus side notes in parentheses ("Save (or the submit button)")
        const action = step.do.split(/(?<=[.!?])\s|\n/)[0].replace(/\([^)]*\)/g, " ");
        // turning in graded work is the student's click, always (an earlier "and turn it in" doesn't change that)
        if (turnInStep(action, j.goal)) {
          for (const s of j.steps.slice(i)) s.status = "skipped";
          j.status = "done";
          j.summary = TURN_IN_LINE;
          save(j, deps);
          bb("job", "graded_turn_in_left", { step: i + 1 });
          return j;
        }
        if (!j.approved && FINAL.test(action)) {
          j.status = "needs_you";
          j.question = `Everything's ready. Next I'd ${step.do.split("\n")[0].replace(/^./, (c) => c.toLowerCase())}. Want me to go ahead?`;
          save(j, deps);
          bb("job", "needs_you", { step: i + 1, guard: true });
          return j;
        }
        let ok = false;
        let fix = "";
        if (step.interrupted) {
          // stopped mid-step: if it actually happened, don't do it twice (that skipped a survey page)
          step.interrupted = false;
          let v0: Look = await deps.look({ shot: false }).catch(() => ({}));
          let done0 = !step.again && cheapCheck(step.proof, v0) === true; // ("Message sent" on the page can be from something else)
          if (!done0) {
            if (!v0.pageText) v0 = await deps.look({ shot: true }).catch(() => ({}));
            const c0 = await check(step, v0, "(I was stopped partway through this step.)");
            if (!c0.ok && "timedOut" in c0) {
              // can't tell whether it already happened: never do it again blind
              step.interrupted = true;
              j.status = "stuck";
              j.question = COULDNT.stepCheck;
              save(j, deps);
              return j;
            }
            done0 = c0.ok && !!c0.data.done;
          }
          if (done0) {
            step.status = "done";
            step.note = "It had already finished when I was stopped.";
            save(j, deps);
            bb("job", "step_done", { step: i + 1, afterStop: true });
            continue;
          }
        }
        for (let attempt = step.tries; attempt < 3; attempt++) {
          if (deps.aborted()) return stopNow();
          step.status = attempt === 0 ? "doing" : "retrying";
          step.tries = attempt + 1;
          save(j, deps);
          // The whole goal is NOT shown here: seeing it, his hands ran ahead and did the next steps too.
          const context = `(This is ONE step of a bigger job. Do only this step, exactly as written, then finish with done. Don't do anything the step doesn't say, even if it looks like the obvious next thing. Leave other apps, windows and files alone unless this step says otherwise; if you're lost, finish and say what you see.)`;
          const permission = j.approved ? "\n(The student already approved submitting / sending / buying for this job: go ahead without asking.)" + (j.tryAsked ? "\n(Approved using a try: press Check when this step needs it.)" : "") : "";
          const retry =
            attempt > 0 || step.again
              ? `\n(The last try didn't seem to work: ${fix || step.note || "it didn't happen"}. FIRST look at the page: if part of this step already happened (an item already in the cart, a box already filled), don't do that part again. Only fix what's missing or wrong, a different way this time.)`
              : "";
          let r = await deps.doTask(`${step.do}\n${context}${permission}${retry}`);
          j.actions++;
          if (deps.aborted()) return stopNow();
          if (r.status === "quick" && r.rest) {
            r = await deps.doTask(`${r.rest}\n${context}${permission}`);
            j.actions++;
          }
          if (r.status === "stopped") return stopNow();
          if (r.theirs) {
            // he is on a quiz or test they are taking: he stops here, and says so
            for (const s of j.steps.slice(i)) s.status = "skipped";
            j.status = "done";
            j.summary = r.text || IS_IT_REAL;
            save(j, deps);
            bb("job", "their_test_left", { step: i + 1 });
            return j;
          }
          if (r.status === "ask" && r.text === TURN_IN_LINE) {
            // he is at the button that hands it in: that is where his part ends
            for (const s of j.steps.slice(i)) s.status = "skipped";
            j.status = "done";
            j.summary = TURN_IN_LINE;
            save(j, deps);
            bb("job", "graded_turn_in_left", { step: i + 1, at: "button" });
            return j;
          }
          if (r.status === "ask" && /may use up one of your tries/.test(r.text ?? "")) {
            step.status = "todo";
            step.tries = attempt;
            j.status = "needs_you";
            j.question = r.text!;
            j.tryAsked = true;
            save(j, deps);
            bb("job", "needs_you", { step: i + 1, tries: true });
            return j;
          }
          if (r.status === "blocked") {
            // a sign-in / 2-step code / "are you human": the student's part, and it doesn't count as a failed try
            step.status = "todo";
            step.tries = attempt;
            j.status = "needs_you";
            j.question = r.text ?? "I need you to sign in first.";
            save(j, deps);
            bb("job", "blocked", { step: i + 1, question: j.question });
            return j;
          }
          if (r.status === "ask" && !/all filled in/i.test(r.text ?? "") && !RISKY.test(`${r.text ?? ""} ${step.do}`)) {
            // his hands asked something that isn't about submitting / sending / buying: don't bother the student
            r = await deps.doTask(`${step.do}\n${context}\n(Don't ask the student anything: just do this one step exactly as written and nothing more. If there's nothing to click, read what the step asks for and finish with done, putting what you found in the done text.)`);
            j.actions++;
            if (r.status === "stopped" || deps.aborted()) return stopNow();
            if (r.status === "ask") r = { ...r, status: "done" }; // still unsure: let the on-screen check decide
          }
          if (r.status === "ask" && j.approved && RISKY.test(r.text ?? "")) {
            // already approved: his hands asked anyway, so give them the yes and let them do it
            r = await deps.doTask(`${step.do}\n${context}\n(Yes: the student already approved this. Do it now, don't ask again.)`);
            j.actions++;
            if (r.status === "stopped" || deps.aborted()) return stopNow();
          }
          if (r.status === "ask") {
            // Milo's hands want a yes (usually before submitting / sending / buying): wait for the student.
            {
              step.status = "todo";
              step.tries = attempt;
              j.status = "needs_you";
              j.question = r.text ?? "Should I go ahead?";
              save(j, deps);
              bb("job", "needs_you", { step: i + 1, question: j.question });
              return j;
            }
          }
          if (r.text && r.text.length > 3) step.found = r.text.slice(0, 400); // what he read or did, kept for the final answer
          // CHECK it really happened: first from the page itself (free), then the AI.
          let v: Look = await deps.look({ shot: false }).catch(() => ({}));
          const cheap = cheapCheck(step.proof, v);
          if (cheap === true) {
            step.status = "done";
            step.note = `Checked on the page: ${step.proof!.kind.replace("_", " ")} "${step.proof!.value}"`;
            j.cheapChecks = (j.cheapChecks ?? 0) + 1;
            ok = true;
            verifyRecipe(step.do);
            bb("job", "step_done", { step: i + 1, tries: attempt + 1, cheap: true });
            break;
          }
          if (!v.pageText) v = await deps.look({ shot: true }).catch(() => ({})); // no page to read (an app, a canvas page): look at the screen
          let c = await check(step, v, r.text ?? "");
          if (!c.ok && "timedOut" in c) {
            // the check timed out: it may still be running, and doing the step again could do it twice. Stop and ask.
            step.status = "todo";
            step.tries = attempt;
            step.interrupted = true; // "keep going" looks before doing it again
            j.status = "stuck";
            j.question = COULDNT.stepCheck;
            save(j, deps);
            bb("job", "step_unchecked", { step: i + 1 });
            return j;
          }
          if (c.ok && !c.data.done && !v.jpeg) {
            // the quick text check couldn't confirm it: one real look before calling it a miss
            v = await deps.look({ shot: true }).catch(() => v);
            if (v.jpeg) c = await check(step, v, r.text ?? "");
          }
          if (c.ok && c.data.done) {
            step.status = "done";
            step.note = String(c.data.evidence ?? "").slice(0, 200);
            ok = true;
            verifyRecipe(step.do);
            bb("job", "step_done", { step: i + 1, tries: attempt + 1, evidence: step.note });
            break;
          }
          if ((r as { replayed?: boolean }).replayed) failRecipe(step.do); // memory replay didn't hold up
          fix = String((c.ok ? c.data.fix || c.data.evidence : r.text) ?? "");
          step.note = String((c.ok ? c.data.evidence : r.text) ?? "").slice(0, 200);
          bb("job", "step_retry", { step: i + 1, attempt: attempt + 1, why: step.note, fix: fix.slice(0, 200) });
        }
        save(j, deps);
        if (ok) continue;
        // stuck on this step: re-plan the rest once, a different way
        step.status = "failed";
        if (j.replans < 2) {
          j.replans++;
          const done = j.steps.filter((s) => s.status === "done");
          const p = await plan(j.goal, done, `"${step.do}" didn't work after 3 tries: ${step.note ?? ""}`);
          if (p.ok && p.steps.length) {
            // (the step that didn't work may have happened unseen, and the new plan often has it again in other words. Only one step failed, so
            // only one can be a repeat: up to the first that sends, buys or adds, he looks first, and that one is checked before it is done at all.
            // Never the ones after it: a second mail, to someone else, is a new one)
            const acts = p.steps.findIndex((s) => RISKY.test(s.do) || /\badd\b/i.test(s.do));
            j.steps = [...j.steps.slice(0, i + 1), ...p.steps.map((s, n) => (acts < 0 || n > acts ? s : { ...s, again: true as const, ...(n === acts ? { interrupted: true } : {}) }))];
            bb("job", "replanned", { after: i + 1, steps: p.steps.map((s) => s.do.slice(0, 80)) });
            save(j, deps);
            continue;
          }
        }
        j.status = "stuck";
        j.question = `I got stuck on: ${step.do}. ${step.note ?? ""}`.slice(0, 400);
        save(j, deps);
        bb("job", "stuck", { step: i + 1, note: step.note });
        return j;
      }
      // all steps done: does the WHOLE goal hold?
      j.status = "checking";
      save(j, deps);
      let v: Look = await deps.look({ shot: false }).catch(() => ({}));
      if (!v.pageText) v = await deps.look({ shot: true }).catch(() => ({}));
      const g = await within(finalCheck(j.goal, j.steps, v), CHECK_MS, { ok: false as const, text: "timed out" });
      if (!g.ok) {
        // the final check couldn't run (error, timeout): never "done" on faith (RC4). Every step is kept; "keep
        // going" runs the check again.
        j.status = "stuck";
        j.question = COULDNT.jobCheck;
        save(j, deps);
        bb("job", "unchecked", { id: j.id, why: g.text.slice(0, 120) });
        return j;
      }
      if (g.data.complete || !(Array.isArray(g.data.missing) ? g.data.missing : []).length) {
        j.status = "done";
        j.summary = String(g.data.summary || "Done.");
        save(j, deps);
        bb("job", "done", { id: j.id, steps: j.steps.length, actions: j.actions, replans: j.replans });
        return j;
      }
      // something's missing: add steps for it and go again (never "re-check" steps that already passed: that redid a whole survey)
      bb("job", "gaps", { missing: g.data.missing });
      const real = (Array.isArray(g.data.missing) ? g.data.missing : []).filter((m) => typeof m === "string" && m && !/\b(confirm|verify|re-?check|double[- ]check|make sure|ensure|check that|were actually|was actually)\b/i.test(m));
      if (!real.length) {
        // only "confirm / verify X" was left: those steps already passed their own checks, so it's done, but what the
        // checker couldn't confirm is said, never claimed (no re-doing steps: that redid a whole survey)
        const unsure = (Array.isArray(g.data.missing) ? g.data.missing : []).filter((m) => typeof m === "string" && m).slice(0, 2);
        j.status = "done";
        j.summary = `${String(g.data.summary || "Done.")}${unsure.length ? ` I couldn't confirm this part, so give it a quick look: ${unsure.join("; ").replace(/\.$/, "")}.` : ""}`;
        save(j, deps);
        bb("job", "done", { id: j.id, steps: j.steps.length, actions: j.actions, replans: j.replans, gapsIgnored: true });
        return j;
      }
      j.steps.push(...real.slice(0, 4).map((m) => ({ do: m, done_when: m, status: "todo" as StepStatus, tries: 0 })));
      j.status = "running";
      save(j, deps);
    }
    j.status = "stuck";
    j.question = "I did every step but it still isn't all the way done. Can you take a look?";
    save(j, deps);
    return j;
  } catch (e) {
    j.status = "failed";
    j.question = (e as Error).message;
    save(j, deps);
    bb("job", "error", { error: (e as Error).message });
    return j;
  } finally {
    tally();
    save(j, deps);
    stopMeter(j.id);
    onSave = null;
    running = null;
  }
}

/** Is this a long, multi-part task (a job) rather than a quick one? */
export function isJob(text: string): boolean {
  const t = text.toLowerCase();
  if (t.length < 25) return false;
  const clauses = t.split(/\b(?:and then|then|after that|and also|, and|;)\b/).filter((x) => x.trim().length > 6).length;
  const big = /\b(complete|finish|fill (it )?out|fill in|sign (me )?up|register|apply|do (all|every|each|the whole)|every|whole|entire|all of the|each of|step by step|go through|research .* and|compare|find .* and (then )?(add|buy|book|send|write|make)|take care of|handle)\b/.test(t);
  // how many separate things it asks for ("go to… add… check out… place the order" = 4)
  const verbs = new Set(t.match(/\b(go to|open|add|buy|check ?out|place|fill|type|enter|click|press|pick|choose|select|submit|send|write|make|find|answer|save|change|upload|download|compare|book|sign)\b/g) ?? []).size;
  return clauses >= 3 || verbs >= 4 || (big && (clauses >= 2 || verbs >= 2 || t.length > 60));
}
