// Study memory: every answer the student gave, per class, and what that says about each topic (how well they know it
// and when it should come back). Nothing about a topic is stored but the answers: the rest is worked out by replay(),
// so two Macs that hold the same answers always agree, however the answers were split between them.
//
// Each Mac only ever writes its OWN logs (one per class) and keeps a copy of the other Macs' logs. That is what makes
// the sync safe: no Mac overwrites another one's answers.
// Top part: pure rules. Bottom part: the file (study-v2.json) and the sync rows.

import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { log as bb } from "./blackbox";
import type { SyncRow } from "./library";
import { nowId } from "./classMerge";
import { topicKey } from "./topicKey";

/** time, topic key, right?, item id */
export type Answer = { t: number; k: string; r: 0 | 1; i?: string };
/** Counts with no kept answers: from the memory before this one, and answers trimmed off a long log. */
export type Old = Record<string, { r: number; w: number; last: number }>;
export type DeviceLog = { dev: string; classId: string | null; updated: number; names: Record<string, string>; old: Old; log: Answer[] };
export type TopicState = { key: string; name: string; right: number; wrong: number; last: number; stage: number; missed: boolean; due: number; mastery: number | null };

export const STEP_DAYS = [0, 1, 3, 7, 14, 30, 60]; // stage 1..6
export const RETRY_MS = 10 * 60_000;
export const LOG_CAP = 4000;
const DAY = 86_400_000;
const LAST_N = 8; // mastery looks at this many answers
const FADE = 0.8; // each older one counts this much less
const WEAK_UNDER = 0.7;

// ---------------------------------------------------------------- the rules (pure)

// A topic can be called "constructor": plain objects are only ever read through this.
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Two decimals, and never a flat 0 or 1: nobody is ever "done" with a topic. */
const share = (x: number) => Math.min(0.99, Math.max(0.01, Math.round(x * 100) / 100));
const goodAnswer = (a: unknown): a is Answer => {
  const x = a as Answer | null;
  return !!x && typeof x === "object" && typeof x.k === "string" && !!x.k && Number.isFinite(x.t) && (x.r === 0 || x.r === 1);
};

/** What the answers in all the logs of ONE class say about each topic. */
export function replay(logs: DeviceLog[], now: number): TopicState[] {
  const rows = logs.flatMap((l) => l.log.map((a, n) => ({ a, n, dev: l.dev })).filter((x) => goodAnswer(x.a)));
  rows.sort((x, y) => x.a.t - y.a.t || by(x.dev, y.dev) || x.n - y.n);

  type Work = { right: number; wrong: number; last: number; stage: number; missed: boolean; due: number; recent: number[]; r: number; w: number };
  const topics = new Map<string, Work>();
  const topic = (k: string) => {
    let s = topics.get(k);
    if (!s) topics.set(k, (s = { right: 0, wrong: 0, last: 0, stage: 0, missed: false, due: 0, recent: [], r: 0, w: 0 }));
    return s;
  };
  for (const { a } of rows) {
    const s = topic(a.k);
    const t = Math.min(a.t, now); // a clock that ran ahead never puts a topic off for years
    if (a.r === 0) {
      s.wrong++;
      s.stage = Math.floor(s.stage / 2);
      s.missed = true;
      s.due = t + RETRY_MS;
    } else {
      s.right++;
      const first = s.missed || s.stage === 0;
      // right again before it was due is cramming: it counts, but it doesn't move the date
      if (first || t >= s.due) {
        s.stage = first ? Math.max(1, s.stage) : Math.min(6, s.stage + 1);
        s.missed = false;
        s.due = t + STEP_DAYS[s.stage] * DAY;
      }
    }
    s.last = Math.max(s.last, t);
    s.recent.push(a.r);
    if (s.recent.length > LAST_N) s.recent.shift();
  }
  for (const l of logs)
    for (const [k, o] of Object.entries(l.old)) {
      if (!k || !o) continue;
      const s = topic(k);
      s.r += o.r;
      s.w += o.w;
      s.last = Math.max(s.last, o.last);
    }

  // the newest log that has a name for a topic names it
  const newest = [...logs].sort((x, y) => y.updated - x.updated || by(x.dev, y.dev));
  const nameOf = (k: string) => {
    for (const l of newest) {
      const n = own(l.names, k);
      if (n) return n;
    }
    return k;
  };

  return [...topics]
    .map(([key, s]): TopicState => {
      let mastery: number | null = null;
      if (s.recent.length) {
        let sum = 0;
        let all = 0;
        s.recent.reverse().forEach((r, n) => {
          sum += FADE ** n * r;
          all += FADE ** n;
        });
        mastery = share((sum + 0.5) / (all + 1));
      } else if (s.r + s.w > 0) mastery = share((s.r + 0.5) / (s.r + s.w + 1));
      // only old counts: no review date yet, so it is due now
      const missed = s.recent.length ? s.missed : s.w > s.r;
      return { key, name: nameOf(key), right: s.right + s.r, wrong: s.wrong + s.w, last: s.last, stage: s.stage, missed, due: s.due, mastery };
    })
    .sort((x, y) => by(x.key, y.key));
}

/** What should come back now: missed ones first, then the shakiest, then the longest overdue. */
export function dueTopics(states: TopicState[], now: number): TopicState[] {
  return states
    .filter((s) => s.due <= now)
    .sort((a, b) => Number(b.missed) - Number(a.missed) || (a.mastery ?? 1) - (b.mastery ?? 1) || a.due - b.due || by(a.key, b.key));
}

/** What the student keeps getting wrong, shakiest first. */
export function weakTopics(states: TopicState[], n = 4): TopicState[] {
  return states
    .filter((s) => s.wrong > 0 && (s.missed || (s.mastery ?? 1) < WEAK_UNDER))
    .sort((a, b) => (a.mastery ?? 1) - (b.mastery ?? 1) || b.wrong - a.wrong || by(a.key, b.key))
    .slice(0, n);
}

// ---------------------------------------------------------------- one log: its shape, its size, two copies of it

const NAME_MAX = 80;
const ID_MAX = 60;
const MAX_BYTES = 550_000; // one sync row; the server refuses far bigger ones
const KEEP_RECENT = 200; // the newest answers stay answers (they carry the review dates) even when the counts are what's big

type RowData = DeviceLog & { app: "studymem"; v: 2 };
const rowData = (l: DeviceLog): RowData => ({ app: "studymem", v: 2, ...l });
const bytes = (l: DeviceLog) => Buffer.byteLength(JSON.stringify(rowData(l)));
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const key = (k: string) => !!k && k.length <= NAME_MAX;
const count = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);

/** A log read from a file or a sync row: null when it isn't one, bad entries inside it left out. */
function cleanLog(raw: unknown): DeviceLog | null {
  if (!plain(raw)) return null;
  const { dev, classId, updated, names, old, log } = raw;
  if (typeof dev !== "string" || !dev || !(classId === null || (typeof classId === "string" && classId))) return null;
  if (typeof updated !== "number" || !Number.isFinite(updated) || !plain(names) || !plain(old) || !Array.isArray(log)) return null;
  return {
    dev,
    classId,
    updated,
    names: Object.fromEntries(Object.entries(names).filter(([k, n]) => key(k) && typeof n === "string").map(([k, n]) => [k, (n as string).slice(0, NAME_MAX)])),
    old: Object.fromEntries(Object.entries(old).filter(([k, o]) => key(k) && plain(o)).map(([k, o]) => [k, { r: count((o as Old[string]).r), w: count((o as Old[string]).w), last: count((o as Old[string]).last) }])),
    log: log.filter((a): a is Answer => goodAnswer(a) && key(a.k)).map((a) => ({ t: a.t, k: a.k, r: a.r, ...(typeof a.i === "string" && a.i ? { i: a.i.slice(0, ID_MAX) } : {}) })),
  };
}

/** The n oldest answers become counts. Nothing is lost but their dates. */
function fold(l: DeviceLog, n: number): DeviceLog {
  const log = [...l.log].sort((a, b) => a.t - b.t);
  const old = new Map(Object.entries(l.old));
  for (const a of log.splice(0, n)) {
    const o = old.get(a.k) ?? { r: 0, w: 0, last: 0 };
    old.set(a.k, { r: o.r + a.r, w: o.w + (1 - a.r), last: Math.max(o.last, a.t) });
  }
  return { ...l, old: Object.fromEntries(old), log };
}

/** Keep a log under LOG_CAP answers and MAX_BYTES. */
function fit(l: DeviceLog): DeviceLog {
  if (l.log.length > LOG_CAP) l = fold(l, l.log.length - LOG_CAP);
  let size = bytes(l);
  while (size > MAX_BYTES && l.log.length > KEEP_RECENT) {
    // an answer is 30 bytes or more: a guess at how many must go, at most a tenth of the log at a time
    const n = Math.min(l.log.length - KEEP_RECENT, Math.max(1, Math.min(Math.ceil(l.log.length / 10), Math.ceil((size - MAX_BYTES) / 30))));
    l = fold(l, n);
    size = bytes(l);
  }
  if (size <= MAX_BYTES) return l;
  // the counts alone are too big (thousands of topics): the ones not touched for longest go
  const entries = Object.entries(l.old).sort((a, b) => a[1].last - b[1].last || by(a[0], b[0]));
  const before = entries.length;
  const inLog = new Set(l.log.map((a) => a.k));
  while (size > MAX_BYTES && entries.length) {
    entries.splice(0, Math.max(1, Math.min(Math.ceil(entries.length / 10), Math.ceil((size - MAX_BYTES) / 600))));
    const old = Object.fromEntries(entries);
    l = { ...l, old, names: Object.fromEntries(Object.entries(l.names).filter(([k]) => inLog.has(k) || own(old, k))) };
    size = bytes(l);
  }
  bb("study", "old_dropped", { topics: before - entries.length });
  return l;
}

const content = (l: DeviceLog) => {
  const sorted = (o: object) => Object.entries(o).sort((a, b) => by(a[0], b[0]));
  return JSON.stringify([sorted(l.names), sorted(l.old).map(([k, o]) => [k, o.r, o.w, o.last]), l.log.map((a) => [a.t, a.k, a.r, a.i ?? ""])]);
};

/** This Mac's own log came back from the cloud (it was restored, or its file was rebuilt): both copies hold the
 *  same answers up to some point, so take everything once. */
function union(mine: DeviceLog, row: DeviceLog): DeviceLog {
  const old = new Map(Object.entries(mine.old));
  for (const [k, o] of Object.entries(row.old)) {
    const m = old.get(k);
    old.set(k, m ? { r: Math.max(m.r, o.r), w: Math.max(m.w, o.w), last: Math.max(m.last, o.last) } : o);
  }
  const seen = new Set<string>();
  const log = [...mine.log, ...row.log]
    .filter((a) => {
      const id = JSON.stringify([a.t, a.k, a.r, a.i ?? ""]);
      // one copy may have turned this answer into a count already
      if (seen.has(id) || a.t <= (old.get(a.k)?.last ?? -Infinity)) return false;
      seen.add(id);
      return true;
    })
    .sort((a, b) => a.t - b.t);
  const names = mine.updated >= row.updated ? { ...row.names, ...mine.names } : { ...mine.names, ...row.names };
  const both = fit({ ...mine, names, old: Object.fromEntries(old), log });
  const has = content(both);
  const more = has !== content(row); // more than the cloud's copy: it has to look newer than that copy to go up again
  if (has === content(mine) && (more ? mine.updated > row.updated : mine.updated >= row.updated)) return mine; // nothing new
  return { ...both, updated: Math.max(mine.updated, row.updated) + (more ? 1 : 0) };
}

// ---------------------------------------------------------------- the file

type Store = { v: 2; dev: string; host: string; logs: DeviceLog[] };
let cache: Store | null = null;
const listeners: (() => void)[] = [];
/** "The student answered something": sync follows up a few seconds later. */
export function onStudyChange(fn: () => void): void {
  listeners.push(fn);
}
export function _resetForTests(): void {
  cache = null;
}

const inData = (name: string) => path.join(app.getPath("userData"), name);
const newDev = () => crypto.randomBytes(6).toString("hex");
/** Which Mac this is. Without the part after the first dot: macOS changes that with the network ("mac.local", "mac.lan"). */
const thisHost = () => crypto.createHash("sha256").update(os.hostname().split(".")[0].toLowerCase()).digest("hex").slice(0, 16);

function persist() {
  try {
    fs.mkdirSync(app.getPath("userData"), { recursive: true });
    const tmp = inData("study-v2.json.tmp");
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, inData("study-v2.json")); // never leave a half-written memory
  } catch (e) {
    bb("study", "save_failed", { error: (e as Error).message });
  }
}

/** First run: what the memory before this one knew becomes counts, under its class. That file stays as it is. */
function firstRun(): Store {
  const dev = newDev();
  const logs = new Map<string | null, DeviceLog>();
  let skills: unknown = null;
  try {
    skills = JSON.parse(fs.readFileSync(inData("study-memory.json"), "utf8"))?.skills;
  } catch {
    /* none, or unreadable: start empty */
  }
  for (const [name, s] of Object.entries(plain(skills) ? skills : {})) {
    const k = topicKey(name);
    if (!k || !plain(s)) continue;
    const classId = typeof s.classId === "string" && s.classId ? s.classId : null;
    let l = logs.get(classId);
    if (!l) logs.set(classId, (l = { dev, classId, updated: Date.now(), names: {}, old: {}, log: [] }));
    const o = own(l.old, k) ?? { r: 0, w: 0, last: 0 };
    if (!own(l.names, k) || count(s.last) >= o.last) l.names[k] = name.trim().slice(0, NAME_MAX).trim();
    l.old[k] = { r: o.r + count(s.right), w: o.w + count(s.wrong), last: Math.max(o.last, count(s.last)) };
  }
  return { v: 2, dev, host: thisHost(), logs: [...logs.values()].map(fit) };
}

function store(): Store {
  if (cache) return cache;
  const file = inData("study-v2.json");
  let text: string | null = null;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") text = ""; // there, but unreadable
  }
  let raw: unknown = null;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON: set aside below */
  }
  if (plain(raw) && raw.v === 2 && typeof raw.dev === "string" && /^[0-9a-f]{12}$/.test(raw.dev) && Array.isArray(raw.logs)) {
    const host = thisHost();
    // Migration Assistant copied this file from another Mac: that Mac may still be in use, and two Macs writing one
    // log would overwrite each other. The copied logs stay, as the other Mac's.
    const moved = typeof raw.host === "string" && raw.host !== host;
    cache = { v: 2, dev: moved ? newDev() : raw.dev, host, logs: raw.logs.map(cleanLog).filter((l): l is DeviceLog => !!l) };
    if (raw.host !== host) persist();
    if (moved) bb("study", "new_mac", { logs: cache.logs.length });
    return cache;
  }
  if (text !== null) {
    bb("study", "bad_file", { size: text.length });
    try {
      fs.renameSync(file, inData("study-v2.bad.json"));
    } catch {
      /* it gets written over */
    }
  }
  cache = firstRun();
  persist(); // now, so the device id never changes and the old counts are never moved twice
  return cache;
}

/** One answer. The old counts are moved (first run) before it is added, so it is never counted twice. */
export function recordAnswer(a: { classId: string | null; topic: string; right: boolean; item?: string; at?: number }): void {
  try {
    const s = store();
    const k = topicKey(a.topic);
    if (!k) return;
    const classId = a.classId || null;
    const now = Date.now();
    const t = typeof a.at === "number" && Number.isFinite(a.at) ? Math.min(a.at, now) : now;
    const i = String(a.item ?? "").slice(0, ID_MAX);
    const at = s.logs.findIndex((l) => l.dev === s.dev && l.classId === classId);
    const l: DeviceLog = at >= 0 ? s.logs[at] : { dev: s.dev, classId, updated: 0, names: {}, old: {}, log: [] };
    // a new log object each time: a sync that is on its way keeps the one it started with
    const next = fit({
      ...l,
      updated: Math.max(now, l.updated + 1),
      names: { ...l.names, [k]: String(a.topic).trim().slice(0, NAME_MAX).trim() },
      log: [...l.log, { t, k, r: a.right ? 1 : 0, ...(i ? { i } : {}) }],
    });
    if (at >= 0) s.logs[at] = next;
    else s.logs.push(next);
    persist();
    for (const fn of listeners) fn();
  } catch (e) {
    bb("study", "record_failed", { error: (e as Error).message });
  }
}

/** Classes that go by another id now (classMerge.ts). The answers stay where each Mac wrote them, and are read as one class's. */
let aka: Record<string, string> = {};
export const studyAka = (a: Record<string, string>) => void (aka = a);
const isOf = (l: DeviceLog, classId: string | null) => l.classId === classId || (!!l.classId && !!classId && nowId(aka, l.classId) === nowId(aka, classId));

/** Every topic of one class (null: work with no class), from all the student's Macs. */
export function topicStates(classId: string | null, now: number = Date.now()): TopicState[] {
  return replay(store().logs.filter((l) => isOf(l, classId || null)), now);
}

/** The last answer to each question of one class: when, and was it right. (Old answers that became counts have none.) */
export function lastAnswers(classId: string): Map<string, { at: number; right: boolean }> {
  const last = new Map<string, { at: number; right: boolean }>();
  for (const l of store().logs)
    if (isOf(l, classId)) for (const a of l.log) if (a.i && a.t >= (last.get(a.i)?.at ?? -Infinity)) last.set(a.i, { at: a.t, right: a.r === 1 });
  return last;
}

// ---------------------------------------------------------------- sync (rides on the "library" kind)

const rowId = (l: DeviceLog) => `sm2:${l.dev}:${l.classId ?? "-"}`;

/** One row per log, the other Macs' too (a Mac that is gone still has its answers in the cloud). */
export function studySyncRows(): SyncRow[] {
  return store().logs.map((l) => ({ id: rowId(l), updated: l.updated, data: rowData(l) }));
}

/** Bring in what came down. Returns how many logs changed. */
export function applyStudyRows(rows: SyncRow[]): number {
  const s = store();
  let n = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.deleted || typeof r.id !== "string" || !r.id.startsWith("sm2:")) continue;
    const d = r.data as Partial<RowData> | null | undefined;
    if (!plain(d) || d.app !== "studymem" || d.v !== 2) continue;
    const l = cleanLog(d);
    if (!l || rowId(l) !== r.id) continue;
    const i = s.logs.findIndex((x) => x.dev === l.dev && x.classId === l.classId);
    if (i < 0) s.logs.push(l);
    else if (l.dev === s.dev) {
      const both = union(s.logs[i], l);
      if (both === s.logs[i]) continue;
      s.logs[i] = both;
    } else if (l.updated > s.logs[i].updated) s.logs[i] = l;
    else continue;
    n++;
  }
  if (n) persist();
  return n;
}
