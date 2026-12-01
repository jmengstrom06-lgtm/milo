// Which cases a real-AI bench runs. Pure and deterministic (no AI, no clock unless asked).
//
//   (unset)            full: every case. The nightly and every "full-evals" PR run use this.
//   EVAL_SLICE=pr      the PR slice: a FIXED subset (same cases on every push) for quick feedback while a PR
//                      is still changing. Every category is covered; each category keeps ceil(n / 3) cases,
//                      so a bench never runs fewer than a third of its cases. Merge only after a FULL run.
//   EVAL_SLICE=sample  the nightly's drift check for a suite whose inputs haven't changed: a seeded random 20%
//                      (EVAL_SAMPLE, default 0.2) of each category, at least one per category. The seed is
//                      EVAL_SEED (the nightly passes the date), so a night is reproducible.
//
// Same cases, same checks, same bars: a slice only decides WHICH cases run. Scores are over the cases that ran.
// The picks are listed in the log ("SLICE ..." line) and documented in docs/engineering/EVAL_SLICES.md.

export type SliceMode = "full" | "pr" | "sample";
export type Slice = { mode: SliceMode; fraction: number; seed: string };

/** The PR slice keeps this share of every category (rounded up, at least one). */
export const PR_FRACTION = 1 / 3;
/** The fixed seed of the PR slice. Changing it changes which cases PRs run: do it on purpose only. */
export const PR_SEED = "pr-slice-v1";
export const SAMPLE_FRACTION = 0.2;

export function sliceFromEnv(env: Record<string, string | undefined> = process.env): Slice {
  const m = (env.EVAL_SLICE ?? "").trim().toLowerCase();
  if (m === "pr") return { mode: "pr", fraction: PR_FRACTION, seed: PR_SEED };
  if (m === "sample") {
    const f = Number(env.EVAL_SAMPLE);
    return { mode: "sample", fraction: f > 0 && f <= 1 ? f : SAMPLE_FRACTION, seed: (env.EVAL_SEED ?? "").trim() || "sample" };
  }
  return { mode: "full", fraction: 1, seed: "" };
}

/** A stable 32-bit hash (FNV-1a). (pure) */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** How many of n cases a category keeps. Never 0 for a non-empty category. (pure) */
export const keepCount = (n: number, fraction: number) => (n <= 0 ? 0 : Math.min(n, Math.max(1, Math.ceil(n * fraction - 1e-9))));

export type Picked<T> = { picked: T[]; mode: SliceMode; byCat: Record<string, { ran: number; of: number }>; line: string };

/**
 * Pick the cases to run. Within each category, cases are ranked by a hash of (seed, suite, key) and the first
 * keepCount() run, in their original order. Adding a case moves at most that case in or out. (pure)
 */
export function pickCases<T>(suite: string, items: T[], key: (t: T, i: number) => string, cat: (t: T, i: number) => string, slice: Slice = sliceFromEnv()): Picked<T> {
  const byCat: Record<string, { ran: number; of: number }> = {};
  const groups = new Map<string, number[]>();
  items.forEach((t, i) => {
    const c = cat(t, i) || "other";
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(i);
  });
  const keep = new Set<number>();
  for (const [c, idx] of groups) {
    const n = slice.mode === "full" ? idx.length : keepCount(idx.length, slice.fraction);
    const ranked = [...idx].sort((a, b) => hash32(`${slice.seed}|${suite}|${key(items[a], a)}`) - hash32(`${slice.seed}|${suite}|${key(items[b], b)}`) || a - b);
    ranked.slice(0, n).forEach((i) => keep.add(i));
    byCat[c] = { ran: n, of: idx.length };
  }
  const picked = items.filter((_, i) => keep.has(i));
  const cats = Object.entries(byCat).map(([c, v]) => `${c} ${v.ran}/${v.of}`).join(", ");
  const line = slice.mode === "full" ? `SLICE full ${picked.length}/${items.length}` : `SLICE ${slice.mode} ${picked.length}/${items.length} (${slice.mode === "pr" ? "fixed PR slice" : `seed ${slice.seed}`}; ${cats})`;
  return { picked, mode: slice.mode, byCat, line };
}

/** pickCases + print the SLICE line (the nightly status reads it) and, outside a full run, which cases ran. */
export function sliceCases<T>(suite: string, items: T[], key: (t: T, i: number) => string, cat: (t: T, i: number) => string, slice: Slice = sliceFromEnv()): T[] {
  const p = pickCases(suite, items, key, cat, slice);
  console.log(p.line);
  if (p.mode !== "full") console.log(`  running: ${p.picked.map((t) => key(t, items.indexOf(t))).join(" | ").slice(0, 1500)}`);
  return p.picked;
}

/** One named unit of a bench (a block of checks that runs as a whole), with its category. */
export type Unit = { id: string; cat: string };
/** The ids of the units to run this time (for benches made of blocks rather than a case list). */
export function sliceUnits(suite: string, units: Unit[], slice: Slice = sliceFromEnv()): Set<string> {
  return new Set(sliceCases(suite, units, (u) => u.id, (u) => u.cat, slice).map((u) => u.id));
}

/** False when a bench file is only imported for its case list (unit tests, the slice doc): then it must not run. */
export const runsAsBench = (env: Record<string, string | undefined> = process.env) => !env.VITEST && !env.EVAL_CATALOG_ONLY;
