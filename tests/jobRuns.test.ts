// Whole normal jobs, small to large, played call by call against the real rules (a throwaway Postgres): each one that is let in must come to
// its end. A job may be told "not now" before it starts; it may never die halfway for its size. How many calls a job makes, how long an answer
// may be and how many run side by side is what the app does (homeworkAsk.ts, assignmentWriter.ts, studyPrompts.ts, reading.ts, jobs.ts ...);
// how much is written is an estimate on the high side. No AI is asked.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { costMicros, jobOf, NONE, worst } from "../backend/milo/spendCore";
import { pgBin } from "./helpers/roomsPg";
import { startSpend } from "./helpers/spendPg";

const S = "claude-sonnet-5-5";
/** `pages`: tokens that every call of the job reads again, from the cache once one call that came before has ended. `gone`: it is cold again. */
type Call = { in: number; pages?: number; max: number; out: number; search?: number; did?: number };
type Step = { at: number; calls: Call[]; /** its pages are in the cache already */ warm?: boolean };
type Run = { name: string; kind: string; size?: number; pages?: number; steps: Step[]; /** the app couldn't say how large it is */ blind?: true };
const many = (n: number, c: Call): Call[] => Array.from({ length: n }, () => c), SCREEN = 4784;
/** The list of the questions was made before the job is asked for, and left its pages in the cache. `gone`: longer than 5 minutes ago. Then, from 5
 *  pages on, the first group goes alone (homeworkRun.ts). */
const homework = (n: number, pages: number, each = SCREEN, gone = false): Step[] => {
  const group: Call = { in: 2500, pages: pages * each, max: 12_000, out: 3500 }, g = Math.ceil(n / 6);
  return gone && pages >= 5 ? [{ at: 1, calls: [group] }, { at: 4, calls: many(g - 1, group) }] : [{ at: 4, warm: !gone, calls: many(g, group) }];
};
const fill = (screens: number): Step[] => [{ at: 1, calls: many(screens, { in: 6500, max: 6000, out: 1300 }) }];
const paper = (p: number): Step[] => [
  { at: 1, calls: [{ in: 4000, max: 3000, out: 1500 }] }, { at: 1, calls: [{ in: 3000, max: 3000, out: 2500, search: 5, did: 4 }] },
  { at: 3, calls: many(Math.max(3, Math.ceil(p * 0.9)), { in: 9000, max: 12_000, out: 3500 }) }, { at: 3, calls: many(Math.ceil(p / 3), { in: 12_000, max: 3000, out: 1800 }) }, { at: 3, calls: many(Math.ceil(p / 4), { in: 10_000, max: 12_000, out: 3000 }) }];
const study = (n: number, material: number): Step[] => [
  { at: 5, calls: many(Math.ceil(n / 4), { in: material, max: 6500, out: 4000 }) }, { at: 3, calls: many(Math.ceil(n / 4), { in: material / 2, max: 3000, out: 1500 }) }, { at: 3, calls: many(n, { in: 1500, max: 900, out: 500 }) }];
const quiz = (tokens: number): Step[] => [{ at: 1, calls: [{ in: tokens + 16_000, max: 6000, out: 4500 }] }];
const read = (p: number, tokens: number): Step[] => [{ at: 1, calls: Array.from({ length: Math.ceil(p / 90) }, (_, i) => ({ in: Math.min(90, p - 90 * i) * tokens + 2500, max: 12_000, out: 8000 })) }];
const mac = (rounds: number): Step[] => [{ at: 1, calls: [{ in: 5000, max: 2500, out: 1200 }, ...many(rounds, { in: 6500, max: 1500, out: 600 }), ...many(Math.ceil(rounds / 4), { in: 6500, max: 600, out: 250 })] }];

const RUNS: Run[] = [
  ...[[1, 1], [15, 1], [15, 4], [15, 5], [15, 10], [15, 20], [30, 5], [60, 4], [60, 20]].flatMap(([n, p]) => [false, true].map((gone) => ({ name: `homework, ${n} problems, ${p} screens${gone ? ", cache gone" : ""}`, kind: "homework", size: n, pages: p, steps: homework(n, p, SCREEN, gone) }))),
  { name: "homework, 30 problems, 40 screens, cache gone", kind: "homework", size: 30, pages: 40, steps: homework(30, 40, 2700, true) }, // (more than 20 screens go along smaller)
  { name: "homework, 100 problems, 20 pages of a PDF", kind: "homework", size: 100, pages: 20, steps: homework(100, 20, 3000, true) },
  { name: "homework, only problem 16 of 40 screens", kind: "homework", size: 1, pages: 40, steps: homework(1, 40, 2900, true) },
  { name: "homework, 4 problems of a Word file with 40 pictures", kind: "homework", size: 4, pages: 40, steps: homework(4, 40, 3450, true) },
  { name: "the same, and nobody said how many pages", kind: "homework", size: 4, blind: true, steps: homework(4, 40, 3450, true) },
  { name: "homework, 15 problems, 20 screens, nothing said", kind: "homework", blind: true, steps: homework(15, 20, SCREEN, true) },
  ...[[1, 1], [12, 12], [30, 30], [30, 10]].map(([n, p]) => ({ name: `filling in ${n} problems on ${p} screens`, kind: "fill", size: n, pages: p, steps: [{ at: 1, calls: many(p, { in: 6500, max: 6000, out: 400 + 900 * Math.ceil(n / p) }) }] })),
  { name: "filling in 30 screens, nothing said", kind: "fill", blind: true, steps: fill(30) },
  ...[1, 5, 12].map((p) => ({ name: `paper, ${p} pages`, kind: "paper", size: p, steps: paper(p) })),
  ...[8, 20, 30].map((p) => ({ name: `long paper, ${p} pages`, kind: "long_paper", size: p, steps: paper(p) })),
  ...[4, 12, 40].map((n) => ({ name: `study set, ${n}`, kind: "study_set", size: n, steps: study(n, 15_000) })),
  ...[8, 20, 40].map((n) => ({ name: `practice exam, ${n}`, kind: "practice_exam", size: n, steps: study(n, 15_000) })),
  { name: "quiz prep, two PDFs of 40 pages", kind: "practice_exam", size: 8, pages: 80, steps: quiz(80 * 3500) },
  { name: "the same, and nobody said how many pages", kind: "practice_exam", size: 8, blind: true, steps: quiz(80 * 3500) },
  { name: "study guide", kind: "study_guide", steps: [{ at: 1, calls: [{ in: 40_000, max: 8000, out: 6000 }, { in: 45_000, max: 8000, out: 6000 }] }] },
  { name: "study guide, a large class", kind: "study_guide", steps: [{ at: 1, calls: many(3, { in: 40_000, max: 8000, out: 5000 }) }] },
  ...[[5, 3500], [40, 3500], [40, 5000], [100, 3500]].map(([p, t]) => ({ name: `reading, ${p} pages of ${t}`, kind: "reading", size: p, steps: read(p, t) })),
  ...[[100, 5000], [300, 3500], [300, 5000], [900, 3500]].map(([p, t]) => ({ name: `book, ${p} pages of ${t}`, kind: "book", size: p, steps: read(p, t) })),
  ...[5, 10, 30].map((n) => ({ name: `deck, ${n} slides`, kind: "deck", size: n, steps: [{ at: 1, calls: [{ in: 15_000, max: 14_000, out: Math.min(14_000, 2000 + 500 * n) }, { in: 20_000, max: 14_000, out: Math.min(14_000, 1000 + 500 * n) }] }] })),
  { name: "research", kind: "research", steps: [{ at: 1, calls: [{ in: 3000, max: 5000, out: 3500, search: 5, did: 5 }, { in: 45_000, max: 9000, out: 4500 }] }] },
  ...[8, 20, 30].map((n) => ({ name: `Mac job, ${n} actions`, kind: "mac_job", steps: mac(n) })),
  { name: "Mac job, 40 actions, nothing said", kind: "mac_job", blind: true, steps: mac(40) },
  { name: "a tool", kind: "other", steps: [{ at: 1, calls: many(2, { in: 6000, max: 12_000, out: 8000 }) }] },
];

const has = !!pgBin();
let pg: ReturnType<typeof startSpend>, n = 0;
beforeAll(() => void (has && (pg = startSpend("jobs"))), 60_000);
afterAll(() => pg?.stop());
const LIMIT: Record<string, number> = { go: 3_000_000, pro: 9_000_000 };
/** Plays it. `left`: what is left of the month. */
async function play(plan: string, left: number, r: Run): Promise<{ end: string; cost: number; at: string }> {
  const u = `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`, job = randomUUID(), j = jobOf(r.kind, r.size, r.pages)!;
  await pg.sql(`insert into auth.users (id) values ('${u}'); update public.profiles set plan = '${plan}' where id = '${u}'; insert into public.spend_months (user_id, month, spent_micros) values ('${u}', date_trunc('month', now() at time zone 'America/Chicago')::date, ${LIMIT[plan] - left})`);
  const o = await pg.rpc("spend_job_open", { p_user: u, p_id: job, p_kind: j.kind, p_size: j.size, p_usual: j.usual, p_room: j.room, p_stop: j.stop });
  if (o.state !== "ok") return { end: o.state === "room" ? "not now" : o.state, cost: 0, at: "" };
  let cost = 0, warm = false, done = 0;
  for (const s of r.steps) {
    const wait = [...s.calls], runs: { id: string; price: number; writes: boolean }[] = [];
    warm ||= !!s.warm;
    while (wait.length || runs.length) {
      const c = wait[0];
      let held = "";
      if (c && runs.length < s.at) {
        const h = await pg.rpc("spend_hold", { p_user: u, p_feature: "claude", p_model: S, p_held: worst(S, { base: c.in + (c.pages ?? 0) + 500, cache: c.pages ? "5m" : "", searches: c.search ?? 0, maxTokens: c.max }), p_small_model: "h", p_small_held: 0, p_most_open: 24, p_kind: "claude", p_amount: 1, p_job: job });
        held = h.state;
        if (h.id) {
          expect(h).toMatchObject({ model: S, job: true });
          const again = (c.did ?? 0) * c.in + (9000 * (c.did ?? 0) * ((c.did ?? 0) + 1)) / 2;
          runs.push({ id: h.id, writes: !!c.pages, price: costMicros(S, { ...NONE, in: c.in + again, ...(warm ? { read: c.pages ?? 0 } : { write: c.pages ?? 0 }), out: c.out, searches: c.did ?? 0 }) });
          wait.shift();
          continue;
        }
        if (held !== "busy" || !runs.length) return { end: `died: ${held}`, cost, at: `call ${done + 1}` };
      }
      const x = runs.shift()!; // (the one that began first ends first)
      await pg.rpc("spend_settle", { p_id: x.id, p_status: "done", p_cost: x.price, p_in: 1, p_out: 1, p_read: 0, p_write: 0, p_searches: 0 });
      cost += x.price;
      done++;
      warm ||= x.writes;
    }
  }
  expect((await pg.rpc("spend_job_end", { p_user: u, p_id: job, p_how: "done" })).state).toBe("ended");
  return { end: "finished", cost, at: "" };
}
const some = async <T,>(l: T[], f: (x: T) => Promise<void>) => { const q = [...l]; await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = q.shift()); ) await f(x); })); };

it.runIf(has).each([["go", 1], ["go", 0.4], ["go", 0.3], ["go", 0.2], ["pro", 1], ["pro", 0.2]] as const)("every normal job that starts comes to its end: %s, %d of the month left", async (plan, part) => {
  const left = Math.round(LIMIT[plan] * part), out: Record<string, string> = {};
  await some(RUNS, async (r) => {
    const e = await play(plan, left, r);
    out[r.name] = `${e.end} ${e.at} $${(e.cost / 1e6).toFixed(2)}`;
    // one that nobody could measure may meet the end of the month, never its own stop
    if (r.blind && e.end === "died: month_limit") expect(left - e.cost, r.name).toBeLessThan(700_000);
    else expect(["finished", "not now"], `${r.name}: ${out[r.name]}`).toContain(e.end);
  });
  if (process.env.SHOW) console.log(plan, part, out);
  const starts = (name: string) => out[name].startsWith("finished");
  const usual = ["homework, 15 problems, 5 screens", "homework, 15 problems, 5 screens, cache gone", "study set, 12", "reading, 40 pages of 5000", "deck, 10 slides", "study guide", "a tool", "homework, 1 problems, 1 screens"];
  for (const u of usual) expect(starts(u), u).toBe(true); // (also with a fifth of Go left)
  if (plan === "go" && part === 0.4) for (const u of Object.keys(out).filter((k) => /^homework, 15 problems, \d+ screens(, cache gone)?$/.test(k))) expect(starts(u), u).toBe(true);
  if (plan === "go" && part === 0.3) for (const u of ["homework, only problem 16 of 40 screens", "filling in 12 problems on 12 screens"]) expect(starts(u), u).toBe(true);
  if (part === 1 || plan === "pro") for (const u of ["paper, 5 pages", "homework, 15 problems, 20 screens", "practice exam, 20", "quiz prep, two PDFs of 40 pages", "Mac job, 20 actions", "research"]) expect(starts(u), u).toBe(true);
  if (part === 1) for (const r of RUNS) if (plan === "pro" ? !/900/.test(r.name) : !/900|book, 300|long paper, 30/.test(r.name)) expect(starts(r.name), r.name).toBe(true);
}, 300_000);

it.runIf(has)("the tightest start: exactly its room is left, not a cent more, and it still comes to its end", async () => {
  await some(RUNS.filter((r) => !r.blind), async (r) => {
    const { room } = jobOf(r.kind, r.size, r.pages)!;
    if (room > LIMIT.pro) return;
    expect((await play("pro", room - 1, r)).end, r.name).toBe("not now");
    const e = await play("pro", room, r);
    expect(e.end, `${r.name}: ${e.at} $${e.cost / 1e6} of ${room / 1e6}`).toBe("finished");
  });
}, 300_000);
