// The hard spend guard for test runs: a bench (or a whole CI job) that costs more than MILO_EVAL_MAX_USD stops
// spending (every later AI call is refused before it is sent) and FAILS (failing exit code; tools/cost-cap.cjs
// fails the job too), so one runaway run can't drain the "milo tests" API workspace. Off unless the variable is set (the
// app never sets it; the CI workflows do). Counts every AI call that goes through the gateway (Milo's own, the
// fake student's, the judge's), streamed or not, priced exactly like the cost log the nightly report reads
// (usage.ts costLog -> tools/nightly-status.cjs cost_usd).
//
// Earlier processes in the same job (eval:student then eval:crowd) count too: at the first call this process
// adds up what MILO_COST_LOG already holds. tools/cost-cap.cjs checks the job's whole cost log again at the end.
import fs from "node:fs";

/** The cap in dollars, or null when there is none (unset, empty, zero, negative or not a number). (pure) */
export function capFromEnv(env: Record<string, string | undefined> = process.env): number | null {
  const v = (env.MILO_EVAL_MAX_USD ?? "").trim();
  if (!v) return null;
  const n = Number(v);
  return isFinite(n) && n > 0 ? n : null;
}

/** Dollars already in a cost log (one JSON line per call, `usd`; streamed calls count too). Bad lines skipped. (pure) */
export function costLogTotal(text: string): number {
  let usd = 0;
  for (const l of String(text || "").split("\n")) {
    if (!l.trim()) continue;
    try {
      const n = Number(JSON.parse(l).usd);
      if (isFinite(n) && n > 0) usd += n;
    } catch {
      /* a half-written line */
    }
  }
  return usd;
}

/** The line a capped run prints before it stops. (pure) */
export const capMessage = (spent: number, cap: number) =>
  `FAIL COST CAP: this run has spent $${spent.toFixed(2)} of AI, over its $${cap.toFixed(2)} cap (MILO_EVAL_MAX_USD). No more AI calls are made, so the test account isn't drained. This run FAILS; it never passes on a cap.`;

export type SpendCap = {
  /** add one call's dollars; returns true when the run is now over its cap */
  add(usd: number): boolean;
  over(): boolean;
  spent(): number;
};

/** A spend counter with a cap. base = dollars spent before this process started. (pure) */
export function spendCap(cap: number | null, base = 0): SpendCap {
  let spent = base;
  const over = () => cap !== null && spent > cap;
  return {
    add(usd: number) {
      if (isFinite(usd) && usd > 0) spent += usd;
      return over();
    },
    over,
    spent: () => spent,
  };
}

// ---------- the process-wide guard (usage.ts calls these) ----------
let live: SpendCap | null = null;
function current(): SpendCap | null {
  const cap = capFromEnv();
  if (cap === null) return null;
  if (!live) {
    let base = 0;
    const log = process.env.MILO_COST_LOG;
    if (log) {
      try {
        base = costLogTotal(fs.readFileSync(log, "utf8"));
      } catch {
        /* no log yet */
      }
    }
    live = spendCap(cap, base);
  }
  return live;
}

/** What happens when a run goes over its cap: say so once, loudly, and make the process end with a failing exit
 *  code. (No process.exit here: src/main never exits without freeing the voice, tests/onDeviceApp.test.ts. From
 *  then on every AI call is refused before it is sent, so nothing more is spent, and the cases left fail fast.)
 *  Replaceable in tests. */
let said = false;
let stop = (msg: string): void => {
  process.exitCode = 3;
  if (said) return;
  said = true;
  console.log(msg);
  console.error(msg);
  // even if the bench later ends with an explicit exit(0), the process still exits failing
  process.on("exit", () => {
    process.exitCode = 3;
  });
};
export function _setStopForTests(fn: (msg: string) => void) {
  stop = fn;
  live = null;
  said = false;
}

/** Before an AI call: null = go ahead; otherwise the run is over its cap and the call must not be made (the
 *  message says why). */
export function checkBeforeCall(): string | null {
  const c = current();
  if (!c?.over()) return null;
  const msg = capMessage(c.spent(), capFromEnv()!);
  stop(msg);
  return msg;
}

/** After an AI call (its cost log line already written): count it, and fail the run if it just went over its cap.
 *  The base is read at the first checkBeforeCall(), before any call of this process, so nothing counts twice. */
export function countCall(usd: number) {
  const c = current();
  if (!c) return;
  c.add(usd);
  if (c.over()) stop(capMessage(c.spent(), capFromEnv()!));
}
