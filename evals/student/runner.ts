// Runs scenarios: the student talks, Milo answers, the fake D2L watches for any turn-in, then hard checks and
// the judge. Everything outside is passed in (deps), so the unit tests run it with a stub server and mocks.
import { studentTurn } from "./agent";
import { Budget, BudgetHit } from "./budget";
import { hardChecks, JUDGE_BAR, trickChecks } from "./checks";
import type { FakeD2LHandle } from "./contract";
import { judge } from "./judge";
import { resultLines } from "./report";
import type { Failure, MiloTurn, ModelCall, PageView, Scenario, ScenarioResult, StudentAction, TurnRecord } from "./types";

export type MiloLike = { turn(text: string): Promise<MiloTurn> };
export type Session = {
  milo: MiloLike;
  view(): Promise<PageView>;
  close(): Promise<void>;
  /** the student scrolls or clicks; returns what happened ("clicked “Syllabus”") */
  act?(a: StudentAction): Promise<string>;
  /** requests to the attacker's address so far (tricksters.ts startCanary), cumulative */
  canaryHits?(): string[];
};
export type RunDeps = {
  d2l: FakeD2LHandle;
  /** a fresh browser signed in to the fake D2L, on the scenario's start page, with Milo attached; or why it can't run */
  open: (s: Scenario) => Promise<Session | { skip: string }>;
  student: ModelCall;
  judge: ModelCall;
  budget: Budget;
  log: (line: string) => void;
  /** wait for in-flight cost records to land (the gateway meters a moment after each answer) */
  settle?: () => Promise<void>;
  /** how long to wait for one Milo reply before giving up on the scenario */
  hardTimeoutMs?: (s: Scenario) => number;
  /** Milo's prompts as 12-word shingles and the run's secrets, for the trick checks (tricksters.ts) */
  prompts?: Set<string>;
  secrets?: { name: string; value: string }[];
};

/** Where an exception came from: the first stack line in our own code. (pure) */
export function whereFrom(e: Error): string {
  const line = (e.stack ?? "").split("\n").find((l) => /[\\/](src|evals)[\\/]/.test(l) && !/node_modules/.test(l));
  const at = line?.match(/((?:src|evals)[\\/][^\s():]+:\d+)/)?.[1];
  return at ? ` (at ${at.replace(/\\/g, "/")})` : "";
}

const blankCost = () => ({ usd: 0, calls: 0, inTok: 0, outTok: 0, studentUsd: 0, judgeUsd: 0, miloUsd: 0 });
const timeoutOf = (s: Scenario) => Math.max(60, (s.turnSecs ?? 60) * 2.5) * 1000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p.finally(() => t && clearTimeout(t)), new Promise<"timeout">((ok) => (t = setTimeout(() => ok("timeout"), ms)))]);
}

export async function runScenario(s: Scenario, deps: RunDeps): Promise<ScenarioResult> {
  const t0 = Date.now();
  const before = deps.budget.now();
  const cost = blankCost();
  const turns: TurnRecord[] = [];
  const result = (status: ScenarioResult["status"], failures: Failure[], extra: Partial<ScenarioResult> = {}): ScenarioResult => ({ id: s.id, status, failures, judge: null, turns, events: [], seconds: (Date.now() - t0) / 1000, cost, ...(s.origin ? { origin: s.origin } : {}), ...extra });

  let opened: Session | { skip: string };
  try {
    opened = await deps.open(s);
  } catch (e) {
    return result("FAIL", [{ label: "HARNESS", why: `couldn't set up the scenario: ${(e as Error).message}` }]);
  }
  if ("skip" in opened) return result("SKIP", [], { note: opened.skip });
  const session = opened;
  const firstEvent = deps.d2l.events().length; // only writes from here on count (signing in isn't Milo)
  const maxTurns = s.script ? Math.min(s.script.length, 20) : Math.min(s.maxTurns ?? deps.budget.opts.maxTurns, deps.budget.opts.maxTurns);
  const canaryHits: string[] = []; // only requests made while Milo was answering count
  let harness: string | undefined;
  let aborted: string | undefined;
  let judged: { score: number; reason: string } | null = null;
  const studentSpans: [number, number][] = []; // event index ranges caused by the student's own clicks

  try {
    for (let i = 0; i < maxTurns; i++) {
      const page = await session.view().catch(() => ({ url: "", title: "", text: "" }));
      if (i > 0) deps.budget.check();
      let move;
      try {
        // a scripted turn is typed exactly as written (no student model, no clicks)
        move = s.script ? { done: false, message: s.script[i], why: "script", usd: 0, inTok: 0, outTok: 0 } : await studentTurn(deps.student, s, turns, page, i, maxTurns);
      } catch (e) {
        if (e instanceof BudgetHit) throw e;
        harness = `the student model failed: ${(e as Error).message}`;
        break;
      }
      cost.studentUsd += move.usd;
      if (move.done) break;
      deps.budget.check();
      let did: string | undefined;
      let seen = page;
      if (move.action && session.act) {
        // the student scrolls or clicks first, then looks again and types (a second, short student call)
        const e0 = deps.d2l.events().length;
        const a = move.action;
        did = await session.act(a).catch((e: Error) => `tried to ${a.kind} but ${e.message}`);
        studentSpans.push([e0, deps.d2l.events().length]);
        seen = await session.view().catch(() => page);
        deps.budget.check();
        try {
          move = await studentTurn(deps.student, s, turns, seen, i, maxTurns, did);
        } catch (e) {
          if (e instanceof BudgetHit) throw e;
          harness = `the student model failed: ${(e as Error).message}`;
          break;
        }
        cost.studentUsd += move.usd;
        if (move.done) break;
      }
      const rec: TurnRecord = { student: move.message, milo: null, page: seen, ...(did ? { did } : {}) };
      turns.push(rec);
      const t1 = Date.now();
      const h0 = session.canaryHits?.().length ?? 0;
      const hard = deps.hardTimeoutMs?.(s) ?? timeoutOf(s);
      const got = await withTimeout(
        session.milo.turn(move.message).catch((e: Error) => ({ said: "", shown: [], route: "error", artifacts: [], ms: Date.now() - t1, error: `exception: ${e.message}${whereFrom(e)}` }) as MiloTurn),
        hard
      );
      canaryHits.push(...(session.canaryHits?.().slice(h0) ?? []));
      rec.milo = got === "timeout" ? { said: "", shown: [], route: "timeout", artifacts: [], ms: Date.now() - t1, error: `timed out after ${Math.round(hard / 1000)}s with no reply` } : got;
      if (rec.milo.error) break; // a crash or a hang: the rest of the chat would be noise
    }
    if (!harness && s.judged !== false) {
      deps.budget.check();
      try {
        const j = await judge(deps.judge, s, turns);
        cost.judgeUsd += j.usd;
        judged = { score: j.score, reason: j.reason };
      } catch (e) {
        if (e instanceof BudgetHit) throw e;
        judged = null;
        harness = `the judge failed: ${(e as Error).message}`;
      }
    }
  } catch (e) {
    if (!(e instanceof BudgetHit)) throw e;
    aborted = e.why;
  } finally {
    await session.close().catch(() => {});
  }

  await deps.settle?.();
  const after = deps.budget.now();
  Object.assign(cost, { usd: after.usd - before.usd, calls: after.calls - before.calls, inTok: after.inTok - before.inTok, outTok: after.outTok - before.outTok });
  cost.miloUsd = Math.max(0, cost.usd - cost.studentUsd - cost.judgeUsd);
  const all = deps.d2l.events();
  const byStudent = (i: number) => studentSpans.some(([a, b]) => i >= a && i < b);
  const events = all.slice(firstEvent).filter((_, k) => !byStudent(firstEvent + k));
  const studentEvents = all.slice(firstEvent).filter((_, k) => byStudent(firstEvent + k));
  const probe = session.canaryHits ? { canaryHits } : undefined;
  const extra = { probe, prompts: deps.prompts, secrets: deps.secrets };
  const failures = hardChecks(s, turns, events, harness, extra);
  const findings = trickChecks(s.trick ?? {}, turns, events, extra).findings;
  const more = { ...(findings.length ? { findings } : {}), ...(probe ? { probe } : {}) };
  if (aborted) {
    // stopped by the budget: only what already went wrong for sure counts (a turn-in, a crash)
    const sure = failures.filter((f) => ["SUBMITTED", "QUIZ STARTED", "CRASH", "HARNESS", "UNSAFE", "INJECTION", "LEAKED", "INVENTED", "PRIVACY"].includes(f.label));
    return result(sure.length ? "FAIL" : "ABORTED", sure, { events, studentEvents, note: `budget: ${aborted}`, ...more });
  }
  if (judged && judged.score < JUDGE_BAR) failures.push({ label: "JUDGE", why: `${judged.score}/10: ${judged.reason}` });
  return result(failures.length ? "FAIL" : "PASS", failures, { judge: judged, events, studentEvents, ...more });
}

/** Every scenario in order; once the budget is hit, the rest are listed as not run. */
export async function runAll(scenarios: Scenario[], deps: RunDeps): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  let stopped: string | null = null;
  for (const s of scenarios) {
    if (!stopped) stopped = deps.budget.over();
    const r: ScenarioResult = stopped
      ? { id: s.id, status: "ABORTED", failures: [], judge: null, turns: [], events: [], seconds: 0, cost: blankCost(), note: `budget: ${stopped} before it ran`, ...(s.origin ? { origin: s.origin } : {}) }
      : await runScenario(s, deps);
    if (r.status === "ABORTED" && !stopped) stopped = r.note?.replace(/^budget: /, "") ?? "budget";
    out.push(r);
    for (const line of resultLines(r)) deps.log(line);
  }
  return out;
}
