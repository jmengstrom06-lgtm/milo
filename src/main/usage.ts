// What Milo's thinking costs, measured on every AI call, plus the guardrails that keep one student
// from running up a huge bill. Counts per day (saved), per session, and per "meter" (a job, a bench run).
//
// The server holds the money: every call takes room in the student's month before it is made, big jobs before they start. So for everyone
// whose month the server counts, nothing is limited here: a heavy project day runs to its end on the strong model (Jake, Dec 31). Guests
// too: the server gives each of them a month of their own ($0.50, less than one of these days), so a second limit here would only stop
// the ones the server still has room for.
//
// Only with an older server, which says nothing about a month (guardrails per student per day, in dollars of AI time):
//   soft limit -> the big model is swapped for the small one on anything without a picture
//   hard limit -> no more new AI work today except quick chat on the small model
// Override with MILO_SOFT_BUDGET / MILO_HARD_BUDGET.

import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { userId } from "./account";
import { log as bb } from "./blackbox";
import { monthCounted, monthNow, type Month } from "./monthLimit";
import { readSafe, writeSafe } from "./safeFile";
import { checkBeforeCall, countCall } from "./evalSpendCap";

/** $ per million tokens. Haiku 5.5 is 5x pricier for prompts over 100k tokens. */
const PRICES: Record<string, { in: number; out: number; read: number; write: number; longIn?: number; longOut?: number }> = {
  haiku: { in: 0.1, out: 0.5, read: 0.01, write: 0.125, longIn: 0.5, longOut: 2.5 },
  sonnet: { in: 2, out: 10, read: 0.1, write: 2.5 },
  opus: { in: 4, out: 20, read: 0.2, write: 5 },
};
const priceOf = (model: string) => PRICES[/haiku/i.test(model) ? "haiku" : /opus/i.test(model) ? "opus" : "sonnet"];

export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; /** what the search itself did: billed for each one, beside the tokens */ server_tool_use?: { web_search_requests?: number } | null };

/** Web searches in one call, and what they cost: $10 per 1,000, the same as on the server (backend/milo/spendCore.ts). (pure) */
export const searchesOf = (u: Usage): number => Math.max(0, Number(u.server_tool_use?.web_search_requests) || 0);
const SEARCH_USD = 0.01;

/** Dollars for one call's tokens. (Its web searches are only in the test runs' log and cap, below: in a student's daily budget they
 *  would change when the guardrails kick in, which is Jake's call.) */
export function costOf(model: string, u: Usage): number {
  const p = priceOf(model);
  const inTok = u.input_tokens ?? 0;
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const long = p.longIn !== undefined && inTok + read + write > 100_000;
  const pin = long ? p.longIn! : p.in;
  const pout = long ? p.longOut! : p.out;
  const mul = long ? p.longIn! / p.in : 1;
  return (inTok * pin + (u.output_tokens ?? 0) * pout + read * p.read * mul + write * p.write * mul) / 1e6;
}

type Tally = { calls: number; cost: number; inTok: number; outTok: number; smart: number; fast: number; images: number; /** pieces of work made before anyone asked for them */ ahead?: number };
const blank = (): Tally => ({ calls: 0, cost: 0, inTok: 0, outTok: 0, smart: 0, fast: 0, images: 0 });

const today = () => new Date().toLocaleDateString("en-CA"); // 2026-11-21
let day = { date: today(), t: blank() };
const session = blank();
const meters = new Map<string, Tally>();
let loaded = false;
/** What was made ahead this month, in about how many percent of it (roomAhead). Kept longer than a day. */
let early: { who: string; month: string; percent: number } | null = null;

const file = () => path.join(app.getPath("userData"), "usage.json");
function load() {
  if (loaded) return;
  loaded = true;
  const d = readSafe<{ date?: string; t?: Tally; v?: number; early?: typeof early }>(file);
  if (d?.early && typeof d.early.percent === "number") early = d.early;
  if (d?.date === today() && d.t && d.v === 2) day = { date: d.date, t: { ...blank(), ...d.t } };
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      writeSafe(file(), JSON.stringify({ ...day, v: 2, ...(early ? { early } : {}) }));
    } catch {
      /* not fatal */
    }
  }, 2000);
}

function add(t: Tally, model: string, u: Usage, cost: number, image: boolean) {
  t.calls++;
  t.cost += cost;
  t.inTok += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  t.outTok += u.output_tokens ?? 0;
  if (/haiku/i.test(model)) t.fast++;
  else t.smart++;
  if (image) t.images++;
}

/** Test runs (the nightly sets MILO_COST_LOG): one JSON line per AI call, so each suite's real cost is measured. */
export function costLog(model: string, u: Usage, file = process.env.MILO_COST_LOG, stream = false, what = "other") {
  if (!file) return;
  try {
    const n = searchesOf(u);
    const line = { model, what, usd: Math.round((costOf(model, u) + n * SEARCH_USD) * 1e6) / 1e6, in: u.input_tokens ?? 0, out: u.output_tokens ?? 0, read: u.cache_read_input_tokens ?? 0, write: u.cache_creation_input_tokens ?? 0, ...(n ? { searches: n } : {}), ...(stream ? { stream: true } : {}) };
    fs.appendFileSync(file, JSON.stringify(line) + "\n");
  } catch {
    // never let measuring break a call
  }
}

/** Record one finished AI call (stream = it was a streamed answer, metered from its events). */
export function record(model: string, u: Usage | undefined, image: boolean, stream = false, what = "other") {
  if (!u) return;
  costLog(model, u, process.env.MILO_COST_LOG, stream, what);
  // test runs with MILO_EVAL_MAX_USD: the run fails once it is over its dollar cap (evalSpendCap.ts)
  countCall(costOf(model, u) + searchesOf(u) * SEARCH_USD);
  // Streamed answers are only measured for the test cost log for now: counting them toward a student's daily
  // budget would change when the guardrails kick in, which is Jake's call (docs/engineering/AI_TEST_COSTS.md).
  if (stream) return;
  load();
  if (DEV()) {
    // test runs (npm run test:*) share the installed app's data folder: they must not use up the student's day
    add(session, model, u, costOf(model, u), image);
    for (const m of meters.values()) add(m, model, u, costOf(model, u), image);
    return;
  }
  if (day.date !== today()) day = { date: today(), t: blank() };
  const c = costOf(model, u);
  add(day.t, model, u, c, image);
  add(session, model, u, c, image);
  for (const m of meters.values()) add(m, model, u, c, image);
  save();
}

// ---------- meters (a job, a bench task) ----------
export function startMeter(id: string) {
  meters.set(id, blank());
}
export function stopMeter(id: string): Tally {
  const t = meters.get(id) ?? blank();
  meters.delete(id);
  return t;
}
export const readMeter = (id: string): Tally => ({ ...(meters.get(id) ?? blank()) });

// ---------- guardrails ----------
// While developing and testing (npm run dev / test:*), limits are high so testing doesn't hit them.
const DEV = () => process.env.MILO_DEV === "1";
const ownKey = () => !!process.env.ANTHROPIC_API_KEY;
const SOFT = () => Number(process.env.MILO_SOFT_BUDGET || (DEV() ? 15 : 0.6));
const HARD = () => Number(process.env.MILO_HARD_BUDGET || (DEV() ? 30 : 1.5));
export function spentToday() {
  load();
  return day.date === today() ? day.t.cost : 0;
}
export type Budget = "ok" | "soft" | "hard";
/** Today's limit on this Mac. "ok" for everyone whose month the server counts: it decides, not this. */
export function budget(): Budget {
  if (monthCounted(userId())) return "ok";
  const s = spentToday();
  return s >= HARD() ? "hard" : s >= SOFT() ? "soft" : "ok";
}
/** Work made before the student asks for it (today's practice set, the next part of a lesson, one more example): it saves them a wait, and
 *  costs them their month if they never open it. So only while less than 75% of it is used, where the app first says it runs low, and
 *  AHEAD_A_DAY pieces a day: today's set and the parts of about one long lesson. Past that nothing is refused: it is made when they
 *  press for it. With an older server today's soft limit (budget) is all there is, as before.
 *  And about AHEAD_A_MONTH percent of the month, on every plan: 6 a day would be all of a small one. What a piece takes is worked out from
 *  what the server says is left (percent used, and how many study sets still fit), so there are no dollars and no plans here. */
export const AHEAD_A_DAY = 6, AHEAD_A_MONTH = 10;
/** A study set of the usual size in percent of the month: rather too much than too little. Not known: as on the smallest plan. */
function setShare(m: Month | null): number {
  const n = m?.left?.study_set;
  return n === undefined ? 7 : n < 1 ? Infinity : (100 - m!.percent) / (n + 0.5);
}
const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).slice(0, 7); // (as the server counts)
const earlyNow = (who: string) => (early?.who === who && early.month === thisMonth() ? early.percent : 0);
/** `size`: how much of a usual study set it is. */
export function roomAhead(size = 0): boolean {
  const who = userId();
  if (!monthCounted(who)) return true;
  load();
  const m = monthNow(who); // (null: a new month nobody has asked anything in yet)
  return (!m || m.percent < 75) && earlyNow(who!) + size * setShare(m) <= AHEAD_A_MONTH && ((day.date === today() && day.t.ahead) || 0) < AHEAD_A_DAY;
}
/** One piece of such work begins. */
export function workedAhead(size = 1): void {
  load();
  if (day.date !== today()) day = { date: today(), t: blank() };
  day.t.ahead = (day.t.ahead ?? 0) + 1;
  const who = userId();
  if (who && size) early = { who, month: thisMonth(), percent: earlyNow(who) + size * Math.min(100, setShare(monthNow(who))) };
  save();
}
let warned: Budget = "ok";
/** Called before each AI call: which model to really use, or a refusal (a test run over its cap; an older server's day). */
export function guard(model: string, hasImage: boolean, kind: "chat" | "work"): { model: string; refuse?: string } {
  // a test run already over its dollar cap (MILO_EVAL_MAX_USD) pays for nothing more: the call is refused
  const capped = checkBeforeCall();
  if (capped) return { model, refuse: capped };
  if (ownKey()) return { model }; // a developer's own AI key on this Mac: they pay, no daily limit
  const b = budget();
  if (b !== warned) {
    warned = b;
    bb("usage", "budget", { level: b, spent: Math.round(spentToday() * 1000) / 1000 });
  }
  if (b === "ok") return { model };
  const fast = process.env.MILO_FAST_MODEL || "claude-haiku-5-5";
  // the small model is never refused: it routes requests and answers quick things, and costs almost nothing
  if (b === "hard" && kind === "work" && !/haiku/i.test(model)) return { model, refuse: "I've done a ton of heavy lifting today, so big jobs are paused until tomorrow. I can still chat and help you study." };
  // over the soft line: the small model handles everything it can (pictures still need the big one)
  if (!hasImage && !/haiku/i.test(model)) return { model: fast };
  return { model };
}

export const usageToday = () => {
  load();
  return { ...day.t, soft: SOFT(), hard: HARD() };
};
export const usageSession = () => ({ ...session });
