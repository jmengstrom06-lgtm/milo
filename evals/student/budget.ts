// The run's spending guard: at most N AI calls, $X (default $2) and M minutes per run (the nightly job has 35),
// checked before every AI step.
// A Milo turn already running can't be cut off, so a run can go over by at most one Milo reply. (pure)

export class BudgetHit extends Error {
  constructor(public why: string) {
    super(why);
  }
}

export type Spend = { usd: number; calls: number; inTok: number; outTok: number };
export type BudgetOpts = { maxUsd: number; maxCalls: number; maxTurns: number; maxMinutes: number };

export function budgetFromEnv(env: Record<string, string | undefined> = process.env): BudgetOpts {
  const num = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== "" && isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  return { maxUsd: num(env.STUDENT_BUDGET, 2), maxCalls: num(env.STUDENT_MAX_CALLS, 400), maxTurns: Math.min(20, Math.round(num(env.STUDENT_MAX_TURNS, 8))), maxMinutes: num(env.STUDENT_MAX_MINUTES, 25) };
}

export class Budget {
  constructor(
    public opts: BudgetOpts,
    /** what has been spent so far this run (every AI call: Milo's, the student's, the judge's) */
    private spent: () => Spend,
    private clock: () => number = Date.now
  ) {
    this.start = clock();
  }
  private start: number;
  now(): Spend {
    return this.spent();
  }
  /** null = fine to keep going; otherwise why not */
  over(): string | null {
    const s = this.spent();
    if (s.usd >= this.opts.maxUsd) return `spent $${s.usd.toFixed(2)} of the $${this.opts.maxUsd.toFixed(2)} cap`;
    if (s.calls >= this.opts.maxCalls) return `made ${s.calls} AI calls (cap ${this.opts.maxCalls})`;
    const min = (this.clock() - this.start) / 60e3;
    if (min >= this.opts.maxMinutes) return `ran ${Math.round(min)} minutes (cap ${this.opts.maxMinutes})`;
    return null;
  }
  check() {
    const why = this.over();
    if (why) throw new BudgetHit(why);
  }
}

/** A spend meter you add to by hand (the student and judge calls, and in tests everything). */
export function meter() {
  const s: Spend = { usd: 0, calls: 0, inTok: 0, outTok: 0 };
  return {
    read: (): Spend => ({ ...s }),
    add(usd: number, inTok = 0, outTok = 0) {
      s.usd += usd;
      s.calls++;
      s.inTok += inTok;
      s.outTok += outTok;
    },
  };
}
