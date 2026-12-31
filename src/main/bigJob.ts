// A big job (a whole homework, a paper, a study set ...) told to the server before it starts and when it is over
// (docs/jobs-and-budgets.md). The server keeps room for all of it, so it never dies halfway because the month ran out, and gives back
// what it cost when it failed. Small things never come here.
//
// Which call belongs to which job: everything that runs inside `job.in(...)` knows its job by itself (AsyncLocalStorage), so gateway.ts can
// put the id on every AI call, side calls too, and no feature hands it around. Two jobs at once never mix. An iPhone has no such
// storage: there the kind of a call (`what`) says it (jobsByLabel).
import { app } from "electron";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { backend, userId } from "./account";
import { log as bb } from "./blackbox";
import type { What } from "./costPlan";
import { noteUsage } from "./monthLimit";
import { andSay, fitWords, GIVEN_BACK, PART_BACK, type JobKind } from "./monthWords";
import { readSafe, writeSafe } from "./safeFile";

export type { JobKind } from "./monthWords";
/** failed: it stopped by itself, hit its ceiling, or gave nothing they can use. stopped: the student pressed Stop. */
export type How = "done" | "stopped" | "failed";
/** The server has no room for it now. `text` is ready for the student; `fits` of `unit` would start. */
export type Refused = { why: string; text: string; fits?: number; unit?: string };
export type BigJob = {
  /** Everything it runs is part of the job. */
  in<T>(run: () => T): T;
  /** It is over. What to tell the student when something was given back, else "". Never waits for more than END_MS, and only when it failed. */
  end(how: How): Promise<string>;
  /** AI calls so far. 0 at the end: it cost nothing. */
  readonly calls: number;
};
type Ctx = {
  id: string; who: string; kind: JobKind; calls: number; over: boolean;
  /** asking: no answer yet. on: the server has it. none: it doesn't (an older server, no room): its calls are ordinary ones. lost: nobody knows */
  at: "asking" | "on" | "none" | "lost";
  /** the server's words when it may cost no more: nothing is asked for it again */
  stop: string;
  /** an iPhone only: others of its kind that run beside it, so that nobody can tell whose a call is */
  beside: number;
};

/** A start may cost one short round trip and no more: the student is waiting, and a job can do without (its calls are then ordinary ones,
 *  held by the month's limit all the same). */
export const OPEN_MS = 1000;
/** How long he waits to hear if a failed job was given back, before he says it failed. */
export const END_MS = 2500;
const ASK_MS = 15_000, DAY = 24 * 3600_000;

const here = new AsyncLocalStorage<Ctx>();
/** The jobs that run in this app right now. */
const live = new Map<string, Ctx>();
let byLabel = false;
/** The iPhone: a call belongs to the one job there is of its kind. (A question in a chat about the same kind of thing, asked while it
 *  runs, goes along with it. While two of a kind run, nobody can tell whose a call is: then they are ordinary calls.) */
export const jobsByLabel = () => void (byLabel = true);
const LABELS: Partial<Record<JobKind, What[]>> = { paper: ["paper", "make"], long_paper: ["paper", "make"], deck: ["make"], study_set: ["study"], practice_exam: ["study"], study_guide: ["study"], reading: ["study"], book: ["study"], homework: ["homework"], fill: ["homework"], research: ["lookup"] };

/** The job this call belongs to, or null. (One that is over is nobody's: something it left running is an ordinary call.) */
export function jobNow(what?: What): Ctx | null {
  const c = here.getStore();
  if (c) return c.over ? null : c;
  if (!byLabel || !what) return null;
  const c1 = [...live.values()].find((x) => LABELS[x.kind]?.includes(what));
  return c1 && !c1.beside ? c1 : null;
}
/** The id that goes with its calls. Also while the server hasn't answered, or its answer got lost: it alone knows if the job is there. */
export const idOf = (c: Ctx | null): string | undefined => (c && c.at !== "none" ? c.id : undefined);

// ---- kept on disk, so that a job is also ended after a crash ----
type Kept = { id: string; who: string; at: number; how: How };
const file = () => path.join(app.getPath("userData"), "open-jobs.json");
const kept = (): Kept[] => (readSafe<Kept[]>(file, Array.isArray) ?? []).filter((k) => k && typeof k.id === "string" && typeof k.who === "string" && typeof k.at === "number" && Date.now() - k.at < DAY);
function keep(change: (l: Kept[]) => Kept[]): void {
  try {
    writeSafe(file(), JSON.stringify(change(kept())));
  } catch {
    /* a full disk: the server lets go of its room by itself, 20 minutes after its last call */
  }
}
const drop = (id: string) => keep((l) => l.filter((k) => k.id !== id));

/** One question at the door for jobs. "none": there is no such door (an older server). null: no answer, and nobody knows what became of it. */
async function door(body: Record<string, unknown>): Promise<Record<string, unknown> | "none" | null> {
  try {
    const res = await backend("job", { body: JSON.stringify(body), signal: AbortSignal.timeout(ASK_MS) });
    if (!res) return null; // (no pass right now: nothing was asked. A job that must be ended is told again, or what it cost stays gone)
    if (res.status === 404) return "none";
    const d = res.status === 200 ? ((await res.json().catch(() => null)) as Record<string, unknown> | null) : null;
    if (!d || typeof d.ok !== "boolean") return null;
    if (d.month) noteUsage(userId(), d.month);
    return d;
  } catch {
    return null;
  }
}

/** Ask the server for room. `size`: how much of it there is, in the kind's own unit; `pages`: how many pages, screens and pictures go along
 *  whole with its calls (0: words only). Each is left out when nobody knows. A job inside a job is part of that one, and counts once. */
export async function openJob(kind: JobKind, size?: number, pages?: number): Promise<{ ok: true; job: BigJob } | { ok: false; refused: Refused }> {
  const at = here.getStore(), outer = at && !at.over ? at : null, labels = LABELS[kind] ?? [];
  if (outer) {
    const from = outer.calls;
    return { ok: true, job: { in: (run) => run(), end: async () => "", get calls() { return outer.calls - from; } } };
  }
  const like = byLabel ? [...live.values()].find((x) => LABELS[x.kind]?.some((w) => labels.includes(w))) : undefined;
  if (like) {
    let over = false;
    like.beside++;
    return { ok: true, job: { in: (run) => run(), end: async () => (over || (like.beside--, (over = true)), ""), /* (not known here) */ calls: 1 } };
  }
  const c: Ctx = { id: randomUUID(), who: userId() ?? "", kind, calls: 0, over: false, at: "asking", stop: "", beside: 0 };
  live.set(c.id, c);
  // (before it is asked: a crash while the server answers leaves a job there too)
  keep((l) => [...l, { id: c.id, who: c.who, at: Date.now(), how: "failed" }]);
  const from = Date.now(), n = Number.isFinite(size) && size! >= 1 ? Math.round(size!) : undefined, p = Number.isFinite(pages) && pages! >= 0 ? Math.round(pages!) : undefined;
  let refused: Refused | null = null;
  const answer = door({ op: "open", id: c.id, kind, ...(n ? { size: n } : {}), ...(p === undefined ? {} : { pages: p }) }).then((d) => {
    if (!c.who && userId()) (c.who = userId()!), keep((l) => l.map((k) => (k.id === c.id ? { ...k, who: c.who } : k))); // (the first thing a guest does)
    if (d === null) return void (c.at = "lost");
    if (d === "none" || d.ok === false) (c.at = "none"), drop(c.id);
    else c.at = "on";
    if (d !== "none" && d.ok === false && typeof d.text === "string" && d.text) refused = { why: String(d.why ?? ""), text: d.text, ...(typeof d.fits === "number" && d.fits >= 1 ? { fits: Math.floor(d.fits) } : {}), ...(typeof d.unit === "string" ? { unit: d.unit } : {}) };
  });
  let late: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([answer, new Promise<void>((go) => (late = setTimeout(go, OPEN_MS)))]);
  clearTimeout(late);
  bb("job_room", "open", { kind, size: n ?? 0, pages: p ?? -1, at: c.at, why: (refused as Refused | null)?.why ?? "", ms: Date.now() - from });
  if (refused) {
    live.delete(c.id);
    return { ok: false, refused };
  }
  // The answer that comes later: yes, and the calls from then on count in the job (the ones before were ordinary). No, and it just goes on
  // with ordinary calls: he has begun, it may well fit (the server asks for the most such a job can cost), and stopping it in the middle is
  // what this is there to prevent.
  void sweep();
  let said: Promise<string> | null = null;
  const finish = async (how: How): Promise<string> => {
    await answer; // (one that was over before the server answered is ended all the same)
    if (c.at === "none") return "";
    const d = await door({ op: "end", id: c.id, how });
    if (d === null) return ""; // (it stays on the disk, and is told again)
    drop(c.id);
    if (d === "none" || d.ok !== true || !c.calls) return "";
    bb("job_room", "end", { kind, how, given: String(d.given ?? "") });
    return d.given === "all" || d.given === "part" ? (typeof d.text === "string" && d.text ? d.text : d.given === "all" ? GIVEN_BACK : PART_BACK) : "";
  };
  return {
    ok: true,
    job: {
      in: (run) => here.run(c, run),
      get calls() { return c.calls; },
      end: (asked) => {
        if (said) return said;
        const how: How = c.stop && asked === "done" ? "failed" : asked;
        c.over = true;
        live.delete(c.id);
        if (c.at !== "none") keep((l) => l.map((k) => (k.id === c.id ? { ...k, how } : k)));
        const told = finish(how).catch(() => "");
        said = how === "failed" ? Promise.race([told, new Promise<string>((go) => setTimeout(() => go(""), END_MS))]) : Promise.resolve("");
        return said;
      },
    },
  };
}

/** The whole of it: room is asked for, it runs, and it is ended by what came out (`how`). `note`: what to add when something was given back.
 *  `free`: not one AI call was made. */
export async function bigJob<T>(kind: JobKind, size: number | undefined, run: (job: BigJob) => Promise<T>, how: (r: T) => How, pages?: number): Promise<{ ok: true; value: T; note: string; free: boolean } | { ok: false; refused: Refused }> {
  const o = await openJob(kind, size, pages);
  if (!o.ok) return o;
  try {
    const value = await o.job.in(() => run(o.job));
    return { ok: true, value, note: await o.job.end(how(value)), free: !o.job.calls };
  } catch (e) {
    void o.job.end("failed");
    throw e;
  }
}
/** For everything that answers `{ ok, text }`: no room is an answer like any other, and a failure says when it was given back. `cant` on an
 *  answer: he asks something back, or says kindly why not. `useful`: not all that was asked, but the student has it. Both are no failure. `called`: what its items are ("flashcards"). */
export async function asJob<T extends { ok: boolean }>(kind: JobKind, size: number | undefined, run: (job: BigJob) => Promise<T>, stopped: (r: T) => boolean = () => false, o: { pages?: number; called?: string } = {}): Promise<T | { ok: false; text: string; fits?: number }> {
  const r = await bigJob(kind, size, run, (x) => (x.ok || (x as { cant?: unknown }).cant || (x as { useful?: unknown }).useful ? "done" : stopped(x) ? "stopped" : "failed"), o.pages);
  if (!r.ok) return { ok: false, text: refusedText(kind, r.refused, o.called), ...(fitWords(kind, r.refused.fits) ? { fits: r.refused.fits } : {}) };
  const v = r.value as T & { text?: unknown };
  return r.note && !v.ok && typeof v.text === "string" ? { ...v, text: andSay(v.text, r.note) } : r.value;
}
/** The server's words, and what he can do now. */
export function refusedText(kind: JobKind, r: Refused, called = "questions"): string {
  const fit = fitWords(kind, r.fits, called), text = kind === "study_set" ? r.text.replace(/\b(\d+) items?\b/, (_, n: string) => (n === "1" ? `1 ${called.replace(/s$/, "")}` : `${n} ${called}`)) : r.text;
  return !fit || /\b(?:enough|room) for\b/.test(text) ? text : `${text} There is room for ${fit} right now.`;
}

let sweeping: Promise<void> | null = null;
/** Jobs that were never ended: Aevos crashed or was closed in the middle, or the server couldn't be reached. At every start, and
 *  whenever a new job begins. Only this student's: another one's wait for them (24 hours; the server lets go long before). */
export function sweep(): Promise<void> {
  return (sweeping ??= (async () => {
    for (const k of kept().filter((x) => !live.has(x.id) && x.who === userId())) {
      const d = await door({ op: "end", id: k.id, how: k.how });
      if (d === null) return; // (no connection: next time)
      drop(k.id);
      bb("job_room", "end_late", { how: k.how, given: d === "none" ? "" : String(d.given ?? "") });
    }
  })().catch(() => {}).finally(() => (sweeping = null)));
}
/** The student quits in the middle: that is a Stop, not a failure. */
export function quitJobs(): void {
  if (live.size) keep((l) => l.map((k) => (live.has(k.id) ? { ...k, how: "stopped" } : k)));
}
