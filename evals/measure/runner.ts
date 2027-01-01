// The run itself: one step after the other, what each one cost, and when to stop. No AI, no network and no app code in here
// (tests/measure.test.ts).

/** One line of the cost log (src/main/usage.ts, costLog). `guess`: a call that was sent and gave no count back. */
export type Line = { model: string; what: string; usd: number; in: number; out: number; read: number; write: number; searches?: number; stream?: boolean; guess?: boolean };
export type Done = {
  ok: boolean; why?: string;
  /** graded by code: how many right, of how many */
  right?: number; of?: number; wrong?: string[];
  /** counted beside the grade: "missed", "false alarm" */
  marks?: Record<string, string[]>;
  /** what came out, for a person to read */
  read?: string;
  /** how long the job itself took, when something was checked after it */
  secs?: number;
};
export type Step = {
  part: string; job: string; /** "as today", or the saving that is on */ arm: string; item: string;
  /** dollars: what it should cost, and the most we think it can. A guess, until the first one of its kind has run. */
  usual: number; most: number;
  env?: Record<string, string>; /** steps with the same one share the cached front of their calls, as in one sitting */ sitting?: string;
  run: () => Promise<Done>;
};
export type Row = Omit<Step, "run" | "env" | "usual" | "most"> & Done & { usd: number; secs: number; lines: Line[] };
export type Result = { rows: Row[]; skipped: { job: string; arm: string; item: string; why: string }[]; stopped: string };

export type Deps = {
  cap: number; spent: () => number;
  /** before a step: a fresh front for the cache. After it: every call has ended; its lines, in order. */
  begin: (s: Step) => void; /** runs it as the current one */ within?: (run: () => Promise<Done>) => Promise<Done>; /** it is over its time: whatever it still asks for is refused */ giveUp?: () => void; settle: () => Promise<Line[]>;
  /** why nothing more can run (no credits left, out of time), or "" */
  over: () => string;
  each: (r: Result, row: Row) => void;
  limitMs?: number; now?: () => number;
  /** a job's own most always holds, also when the ones before it cost less (a small cap has no room for a surprise) */ strict?: boolean;
};

const late = <T,>(p: Promise<T>, ms: number, over?: () => void): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => (over?.(), no(new Error(`took over ${Math.round(ms / 60_000)} minutes`))), ms)))]).finally(() => clearTimeout(t));
};

/** Every step in order. One that fails is written down and the next one runs. One whose most doesn't fit under the cap is left out,
 *  and cheaper ones behind it may still run. */
export async function runAll(steps: Step[], d: Deps): Promise<Result> {
  const out: Result = { rows: [], skipped: [], stopped: "" }, now = d.now ?? Date.now, seen = new Map<string, number>();
  for (const s of steps) {
    const { job, arm, item } = s, kind = `${job}|${arm}`;
    out.stopped ||= d.over();
    const most = d.strict ? Math.max(s.most, seen.get(kind) ?? 0) : seen.get(kind) ?? s.most;
    const why = out.stopped || (d.spent() + most > d.cap ? `no room under the $${d.cap.toFixed(2)} cap` : "");
    if (why) {
      out.skipped.push({ job, arm, item, why });
      continue;
    }
    const had = Object.fromEntries(Object.keys(s.env ?? {}).map((k) => [k, process.env[k]]));
    Object.assign(process.env, s.env ?? {});
    d.begin(s);
    const t0 = now();
    const done: Done = await late(Promise.resolve().then(() => (d.within ? d.within(s.run) : s.run())), d.limitMs ?? 600_000, d.giveUp).catch((e) => ({ ok: false, why: String((e as Error)?.message ?? e).slice(0, 200) }));
    const secs = done.secs ?? (now() - t0) / 1000;
    const lines = await d.settle(); // (the switches stay as they are until its last call has ended)
    for (const [k, v] of Object.entries(had)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    const usd = lines.reduce((n, l) => n + l.usd, 0);
    seen.set(kind, Math.max(seen.get(kind) ?? 0, usd * 1.25));
    const row: Row = { part: s.part, job, arm, item, ...(s.sitting ? { sitting: s.sitting } : {}), ...done, usd, secs, lines };
    out.rows.push(row);
    d.each(out, row);
  }
  return out;
}

/** The money is for January: not before the 1st in Chicago, whose calendar the budget goes by. (pure) */
export const tooEarly = (now: number): boolean => new Date(now).toLocaleDateString("en-CA", { timeZone: "America/Chicago" }) < "2027-01-01";

// ---------- the tables ----------
export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const usd = (n: number): string => `$${n.toFixed(n !== 0 && n < 0.1 ? 4 : 2)}`;
const short = (m: string) => (/haiku/i.test(m) ? "small" : /opus/i.test(m) ? "opus" : "big");
const k = (n: number) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
export const kinds = (rows: Row[]): Row[][] => [...rows.reduce((m, r) => m.set(`${r.job}|${r.arm}`, [...(m.get(`${r.job}|${r.arm}`) ?? []), r]), new Map<string, Row[]>()).values()];
const sum = (l: Line[], f: (x: Line) => number) => l.reduce((n, x) => n + f(x), 0);

export const HEAD = ["job", "switch", "runs", "failed", "usual $", "worst $", "usual s", "worst s", "right", "calls", "in", "out", "cache read", "cache write", "searches"];
/** One line for each kind of job. A failed one counts in "failed" alone: half a job's price is no price. The tokens, calls and
 *  searches are an average job's. */
export function table(rows: Row[]): string[][] {
  return kinds(rows).map((g) => {
    const good = g.filter((r) => r.ok), n = Math.max(1, good.length), all = good.flatMap((r) => r.lines), of = g.reduce((x, r) => x + (r.of ?? 0), 0);
    const $ = good.map((r) => r.usd), s = good.map((r) => r.secs), none = !good.length;
    return [g[0].job, g[0].arm, String(g.length), String(g.length - good.length), none ? "-" : usd(median($)), none ? "-" : usd(Math.max(...$)), none ? "-" : median(s).toFixed(1), none ? "-" : Math.max(...s).toFixed(1),
      of ? `${g.reduce((x, r) => x + (r.right ?? 0), 0)}/${of}` : "read it", (all.length / n).toFixed(1), k(sum(all, (l) => l.in) / n), k(sum(all, (l) => l.out) / n), k(sum(all, (l) => l.read) / n), k(sum(all, (l) => l.write) / n), (sum(all, (l) => l.searches ?? 0) / n).toFixed(1)];
  });
}
export const SPLIT = ["job", "switch", "model", "for", "calls", "in", "out", "cache read", "cache write", "searches", "total $"];
/** Where each kind of job's money went: by model and by what the call was for. */
export function split(rows: Row[]): string[][] {
  return kinds(rows).flatMap((g) => {
    const by = new Map<string, Line[]>();
    for (const l of g.flatMap((r) => r.lines)) by.set(`${short(l.model)}${l.guess ? " (no count came back: a guess)" : ""}|${l.what}`, [...(by.get(`${short(l.model)}${l.guess ? " (no count came back: a guess)" : ""}|${l.what}`) ?? []), l]);
    return [...by].map(([key, l]) => [g[0].job, g[0].arm, ...key.split("|"), String(l.length), ...([(x) => x.in, (x) => x.out, (x) => x.read, (x) => x.write] as ((x: Line) => number)[]).map((f) => k(sum(l, f))), String(sum(l, (x) => x.searches ?? 0)), usd(sum(l, (x) => x.usd))]);
  });
}
export const VERSUS = ["job", "switch", "pairs", "as today $", "with it $", "saves", "right as today", "right with it", "went wrong only with it"];
/** Each switch against how it is today, only on what both of them did. */
export function versus(rows: Row[], today: string): string[][] {
  return kinds(rows).filter((g) => g[0].arm !== today).flatMap((g) => {
    const pairs = g.flatMap((on) => { const off = rows.find((r) => r.job === on.job && r.arm === today && r.item === on.item); return off?.ok && on.ok ? [{ on, off }] : []; });
    if (!pairs.length) return [];
    const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length, a = mean(pairs.map((p) => p.off.usd)), b = mean(pairs.map((p) => p.on.usd));
    const got = (x: "on" | "off") => { const of = pairs.reduce((n, p) => n + (p[x].of ?? 0), 0); return of ? `${pairs.reduce((n, p) => n + (p[x].right ?? 0), 0)}/${of}` : "read it"; };
    const worse = pairs.filter((p) => p.on.of !== undefined && (p.on.right ?? 0) / (p.on.of || 1) < (p.off.right ?? 0) / (p.off.of || 1)).map((p) => p.on.item);
    return [[g[0].job, g[0].arm, String(pairs.length), usd(a), usd(b), a ? `${Math.round((1 - b / a) * 100)}%` : "-", got("off"), got("on"), (worse.length > 6 ? `${worse.slice(0, 6).join("; ")} and ${worse.length - 6} more` : worse.join("; ")) || (pairs[0].on.of === undefined ? "read it" : "none")]];
  });
}
/** What was counted beside the grade: which mistakes were missed, which clean pages got a false alarm. */
export function marks(rows: Row[]): string[] {
  return kinds(rows).flatMap((g) => {
    const by = new Map<string, string[]>();
    for (const r of g) for (const [m, l] of Object.entries(r.marks ?? {})) by.set(m, [...(by.get(m) ?? []), ...l]);
    return [...by].map(([m, l]) => `${g[0].job}, ${g[0].arm}: ${m}: ${l.length}${l.length ? ` (${[...new Set(l)].join("; ")})` : ""}`);
  });
}
const bar = (s: string) => s.replace(/\|/g, "/").replace(/\n/g, " ");
export const markdown = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => " --- |").join("")}`, ...rows.map((r) => `| ${r.map(bar).join(" | ")} |`)].join("\n");
export function plain(head: string[], rows: string[][]): string {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  return [head, w.map((n) => "-".repeat(n)), ...rows].map((r) => r.map((c, i) => c.padEnd(w[i])).join("  ").trimEnd()).join("\n");
}
