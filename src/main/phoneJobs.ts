// Work the student gives their Mac from their phone: the rules of one job, for both sides (docs/phone.md, section 4). Pure.
// The phone shows only what the Mac signed. The Mac does only what the phone signed, once, in order, and not too late.
import { keepable, sign, verify, type Envelope, type Link, type SealFor } from "./phoneSeal";

export type JobState = "waiting" | "got" | "working" | "asks" | "done" | "stopped" | "failed" | "refused" | "late";
export const OVER: ReadonlySet<string> = new Set<JobState>(["done", "stopped", "failed", "refused", "late"]);
export type Step = { text: string; state: "doing" | "done" | "failed" };
export type Question = { id: string; text: string; choices: string[] };
export type SaysBody = { state: JobState; steps: Step[]; question: Question | null; end: string };
export type StartBody = { chatId: string; text: string; classId: string | null; files: string[]; until: number };
export type JobRow = { id: string; link_id: string; chat_id: string; created_at?: string; expires_at: string; ask: Envelope[]; says: Envelope | null; state: string; rev?: number; updated_at?: string };
export type LinkRow = { link_id: string; mac_name: string; phone_name: string | null; claim?: Envelope | null; created_at: string; linked_at: string | null; seen_at: string | null; ended_at: string | null };

export const JOB = { most: 12 * 3600e3, aDay: 20, text: 4000, files: 10, keepIds: 60 * 86400e3, asks: 200, on: 150e3 } as const;
const ID = /^[A-Za-z0-9_-]{1,60}$/, UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const sealOf = (l: Link, jobId: string): SealFor => ({ secret: l.secret, linkId: l.linkId, jobId });
const time = (s: string | null | undefined) => { const t = Date.parse(s ?? ""); return Number.isFinite(t) ? t : 0; };
const list = (r: Pick<JobRow, "ask">) => (Array.isArray(r.ask) ? r.ask : []);
/** The job as the phone signed it, or null. (Everything else in the row can be written by whoever has the account's sign-in.) */
export function startOf(l: Link, r: JobRow): StartBody | null {
  const e = list(r)[0], b = e && r.link_id === l.linkId && verify("aevos-phone", sealOf(l, r.id), e) && e.k === "start" && e.n === 0 ? (e.body as Partial<StartBody>) : null;
  return b && typeof b.text === "string" && typeof b.chatId === "string" && typeof b.until === "number" ? { chatId: b.chatId, text: b.text, classId: typeof b.classId === "string" ? b.classId : null, files: Array.isArray(b.files) ? b.files : [], until: b.until } : null;
}
/** The number of the last word this Mac signed itself. -1: none yet. null: something else is there, or a number that can't be counted on
 *  from: nothing may be signed after it. */
export function saidN(l: Link, r: Pick<JobRow, "id" | "link_id" | "says">): number | null {
  if (!r.says) return -1;
  return r.link_id === l.linkId && verify("aevos-mac", sealOf(l, r.id), r.says) && r.says.k === "says" && Number.isSafeInteger(r.says.n) && r.says.n >= 0 && r.says.n < 1e9 ? r.says.n : null;
}

// ---------- the phone ----------
/** The Mac was there in the last two and a half minutes. (`now`: the server's clock) */
export const macOn = (l: Pick<LinkRow, "seen_at" | "linked_at" | "ended_at"> | null | undefined, now: number): boolean => !!l && !l.ended_at && !!l.linked_at && now - time(l.seen_at) < JOB.on;
/** A new job, from the student's own tap on the exact words. `now`: the server's clock. */
export function newJob(l: Link, id: string, a: { chatId: string; text: string; classId?: string | null; files?: string[]; until?: number }, now: number): Pick<JobRow, "id" | "link_id" | "chat_id" | "expires_at" | "ask"> {
  now = Math.round(now);
  const until = Math.round(Math.min(a.until ?? now + JOB.most, now + JOB.most)), text = keepable(a.text).trim();
  if (!UUID.test(id) || !ID.test(a.chatId) || !text || text.length > JOB.text) throw new Error("not a job");
  const body: StartBody = { chatId: a.chatId, text, classId: a.classId ?? null, files: (a.files ?? []).slice(0, JOB.files), until };
  return { id, link_id: l.linkId, chat_id: a.chatId, expires_at: new Date(until).toISOString(), ask: [sign("aevos-phone", sealOf(l, id), { k: "start", n: 0, at: now, body })] };
}
// (counted from what the phone signed itself: a made-up number in between changes nothing)
const nextN = (l: Link, r: JobRow) => 1 + Math.max(-1, ...list(r).map((e) => (verify("aevos-phone", sealOf(l, r.id), e) && Number.isSafeInteger(e.n) ? e.n : -1)));
/** The whole `ask` with the student's answer, or their Stop, added at the end. Write it only over the `rev` that was read. */
export const withAnswer = (l: Link, r: JobRow, to: string, text: string, now: number): Envelope[] => [...list(r), sign("aevos-phone", sealOf(l, r.id), { k: "answer", n: nextN(l, r), at: Math.round(now), body: { to, text: keepable(text).trim().slice(0, JOB.text) } })];
export const withStop = (l: Link, r: JobRow, now: number): Envelope[] => [...list(r), sign("aevos-phone", sealOf(l, r.id), { k: "stop", n: nextN(l, r), at: Math.round(now), body: {} })];

const s = (v: unknown, most: number) => (typeof v === "string" ? keepable(v.slice(0, most)) : "");
export function cleanSays(b: unknown): SaysBody | null {
  const o = b as Partial<SaysBody> | null, q = o?.question as Partial<Question> | null | undefined;
  if (!o || !["got", "working", "asks", ...OVER].includes(String(o.state))) return null;
  return {
    state: o.state as JobState,
    steps: (Array.isArray(o.steps) ? o.steps : []).filter((x) => x && typeof x.text === "string").slice(-30).map((x) => ({ text: s(x.text, 300), state: x.state === "done" || x.state === "failed" ? x.state : "doing" })),
    question: q && typeof q.id === "string" && typeof q.text === "string" ? { id: s(q.id, 60), text: s(q.text, 2000), choices: (Array.isArray(q.choices) ? q.choices : []).filter((c) => typeof c === "string").slice(0, 6).map((c) => s(c, 80)) } : null,
    end: s(o.end, 4000),
  };
}
export type JobView = SaysBody & {
  /** how many times the Mac has spoken: hand the view back as `heard` next time, so an older word is never shown again */ n: number;
  /** the student said stop, and the Mac hasn't said it did */ stopping: boolean;
  /** the question that is open was answered already */ answered: boolean;
  /** something is there that isn't from their Mac. Never show what it says */ odd: boolean;
  /** no word from the Mac for a while, in the middle of it */ lost: boolean;
  /** the account says it is over, the Mac hasn't: never said to be stopped */ cut: boolean;
  over: boolean;
};
/** What the phone may show. Only words the Mac signed count: the `state` column alone is never believed.
 *  `heard`: the last view of this job here. `now`: the server's clock. */
export function jobView(l: Link, r: JobRow, link: LinkRow | null, now: number, heard?: JobView | null): JobView {
  const b = (saidN(l, r) ?? -1) >= 0 ? cleanSays(r.says!.body) : null, mine = startOf(l, r);
  const base = { stopping: false, answered: false, odd: (!!r.says && !b) || !mine, lost: false, cut: false, over: false };
  let v: JobView = b ? { ...base, ...b, n: r.says!.n } : { ...base, state: "waiting", steps: [], question: null, end: "", n: -1 };
  if (heard && heard.n > v.n) v = { ...heard, odd: v.odd };
  // never picked up, and now it is too late by the phone's own signed word (never by the row's): the Mac won't start it any more either
  if (v.n < 0 && mine && now > mine.until) v = { ...v, state: "late" };
  else if (v.n < 0 && link?.ended_at) v = { ...v, state: "late", end: "Your Mac was disconnected after you sent this. I don't know if it started." };
  const over = OVER.has(v.state), asks = list(r), cut = !over && OVER.has(r.state);
  return { ...v, over, question: v.state === "asks" ? v.question : null, cut, stopping: cut || (!over && asks.some((e) => e?.k === "stop")), answered: v.state === "asks" && !!v.question && asks.some((e) => e?.k === "answer" && e.body?.to === v.question!.id), lost: !over && v.n >= 0 && !macOn(link, now) };
}
/** One plain line about it. */
export function jobLine(v: JobView, on: boolean): string {
  if (v.over) return v.end || { done: "Done.", stopped: "Stopped.", failed: "That didn't work.", refused: "Your Mac didn't take this one.", late: "I never heard that your Mac started this one, and it's too late for it to start now." }[v.state as "done"];
  if (v.cut) return "It's stopped on your account, but your Mac hasn't confirmed it. Have a look at it there.";
  if (v.stopping) return v.n < 0 ? "Stopping. Your Mac hasn't started it." : "Stopping...";
  if (v.lost) return "I lost touch with your Mac. It may be asleep or offline.";
  if (v.state === "waiting") return on ? "Waiting for your Mac to pick it up." : "Your Mac is asleep or off. It starts when your Mac is on and Aevos is open.";
  if (v.state === "asks") return v.answered ? "Sent to your Mac." : "He has a question.";
  return v.state === "got" ? v.end || "Your Mac has it." : "Working on your Mac."; // (what it waits for there: "Your Mac is locked. ...")
}

// ---------- the Mac ----------
/** What this Mac did before, on its disk: written before a job starts, so it is never done twice. */
export type MacLog = { v: 1; ids: Record<string, number> };
export const emptyLog = (): MacLog => ({ v: 1, ids: {} });
export function logged(g: MacLog, id: string, now: number): MacLog {
  return { v: 1, ids: Object.fromEntries([...Object.entries(g.ids).filter(([, t]) => now - t < JOB.keepIds), [id, now]]) };
}
export type NoWhy = "bad" | "again" | "many" | "late" | "stopped";
export const NO_WORDS: Record<NoWhy, string> = {
  bad: "This didn't come from your connected iPhone, so I didn't do it.",
  again: "I did this one before, so I didn't do it again.",
  many: `That's ${JOB.aDay} from your phone in one day. I'll take more tomorrow.`,
  late: "I didn't get to this in time, so I didn't start it. Send it again if you still want it.",
  stopped: "Stopped before I started.",
};
/** May this Mac start it? `now`: the server's clock. "wait": another one is going, look again after it. */
export function mayStart(l: Link, r: JobRow, g: MacLog, now: number, busy: boolean): { do: "start"; body: StartBody } | { do: "wait" } | { do: "no"; why: NoWhy } {
  const no = (why: NoWhy) => ({ do: "no" as const, why }), e = list(r)[0];
  if (r.link_id !== l.linkId || !UUID.test(r.id) || !verify("aevos-phone", sealOf(l, r.id), e) || e.k !== "start" || e.n !== 0) return no("bad");
  const b = e.body as Partial<StartBody>;
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > JOB.text || typeof b.chatId !== "string" || !ID.test(b.chatId) || b.chatId !== r.chat_id || typeof b.until !== "number" || b.until - e.at > JOB.most || e.at > now + 10 * 60e3) return no("bad");
  if (Object.prototype.hasOwnProperty.call(g.ids, r.id)) return no("again");
  if (now > b.until) return no("late");
  if (orders(l, r, 0).some((o) => o.k === "stop")) return no("stopped");
  if (Object.values(g.ids).filter((t) => now - t < 86400e3).length >= JOB.aDay) return no("many");
  if (busy) return { do: "wait" };
  return { do: "start", body: { chatId: b.chatId, text: b.text, classId: typeof b.classId === "string" ? b.classId.slice(0, 80) : null, files: (Array.isArray(b.files) ? b.files : []).filter((f): f is string => typeof f === "string" && UUID.test(f)).slice(0, JOB.files), until: b.until } };
}
export type Order = { k: "answer"; n: number; to: string; text: string } | { k: "stop"; n: number };
/** What the phone said after number `last`, in order, each once. A line that isn't signed right is as good as not there. */
export function orders(l: Link, r: JobRow, last: number): Order[] {
  const out: Order[] = [];
  if (r.link_id !== l.linkId) return out;
  for (const e of list(r).slice(0, JOB.asks)) {
    if (!verify("aevos-phone", sealOf(l, r.id), e) || e.n <= last) continue;
    const b = e.body as { to?: unknown; text?: unknown };
    if (e.k === "stop") out.push({ k: "stop", n: e.n });
    else if (e.k === "answer" && typeof b.to === "string" && typeof b.text === "string" && b.text.trim()) out.push({ k: "answer", n: e.n, to: b.to, text: b.text.slice(0, JOB.text) });
    else continue;
    last = e.n;
  }
  return out;
}
/** What the Mac says, signed. */
export const macSays = (l: Link, jobId: string, n: number, at: number, b: SaysBody): Envelope => sign("aevos-mac", sealOf(l, jobId), { k: "says", n, at: Math.round(at), body: cleanSays(b) as unknown as Record<string, unknown> });
