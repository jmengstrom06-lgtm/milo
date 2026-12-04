// Timing marks for one request, from the student's finished words to Milo acting and speaking. Labels and
// milliseconds only, never content. They go to the black box as src "lat" (ev = the mark), tagged with a
// request id, so tools/latency-report.cjs can print per-request timings and medians. Pure (clock passed in).

export const MARKS = [
  "heard_final", // the student's words are final (the request starts here)
  "think_pose", // he shows he's on it (the Thinking pose)
  "route_start", // deciding what it is
  "route_done", // decided (how: local | ai)
  "capture_done", // the screenshot is taken
  "locate_done", // the problem's place is known
  "box_shown", // the purple box is on the problem
  "first_step_ready", // the first lesson step is complete
  "first_audio", // the first sound of his answer
  "progress_line", // the one "Reading problem 37" line (only when a step ran past 1.5 s)
  "done", // the answer is finished
] as const;
export type Mark = (typeof MARKS)[number];

export type MarkLine = { req: string; dt: number } & Record<string, string | number>;
export type MarkLog = (mark: Mark, data: MarkLine) => void;

/** The request that's going on right now, and its marks. Each mark is written once per request. */
export class Stopwatch {
  private n = 0;
  private cur: { req: string; t0: number; seen: Set<string> } | null = null;
  constructor(private log: MarkLog, private now: () => number = () => Date.now()) {}
  /** A new request: its words are final. Returns its id. */
  begin(extra: Record<string, string | number> = {}): string {
    const req = `r${++this.n}`;
    this.cur = { req, t0: this.now(), seen: new Set() };
    this.mark("heard_final", extra);
    return req;
  }
  get req(): string | null {
    return this.cur?.req ?? null;
  }
  /** When the current request started (for marks made in the main process). */
  get t0(): number | null {
    return this.cur?.t0 ?? null;
  }
  /** Mark the current request (once per label). Returns ms since its words were final, or null. */
  mark(mark: Mark, extra: Record<string, string | number> = {}): number | null {
    const c = this.cur;
    if (!c || c.seen.has(mark)) return null;
    c.seen.add(mark);
    const dt = Math.max(0, this.now() - c.t0);
    this.log(mark, { ...extra, req: c.req, dt });
    return dt;
  }
  has(mark: Mark) {
    return !!this.cur?.seen.has(mark);
  }
}

/** A mark made somewhere else (the main process) for a request the renderer started. (pure) */
export function markLine(req: string, t0: number, now: number, extra: Record<string, string | number> = {}): MarkLine {
  return { ...extra, req: String(req).slice(0, 12), dt: Math.max(0, now - t0) };
}
