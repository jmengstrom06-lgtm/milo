// Deadline radar: remembers every assignment Milo has seen in D2L, notices what's NEW and what MOVED,
// and decides when to warn (3 days out, the day before, the morning of). Pure logic: no React, no I/O.
// Its date windows ("tomorrow" = the next calendar day only) are the class store's (src/main/lms/when.ts).

import { dayOffset, dueText, inWindow, PAST_SHOWN, SAME_ITEM_MS, stillShown, windowForDays, windowOf } from "../main/lms/when";

export type Warn = "new" | "moved" | "d3" | "d1" | "today";
/** `checked`: this scan read the class's turn-in status just now; then `done` is what D2L said (missing = D2L
 *  didn't say). Without `checked`, nothing is known about turn-in from this scan. */
export type ScanItem = { title: string; course: string; due: string; due_iso?: string; kind?: string; done?: boolean; checked?: boolean };
/** A remembered turn-in status is trusted this long after D2L confirmed it; after that it's unknown again. */
export const DONE_TRUSTED_MS = 30 * 60e3;
export type RadarItem = {
  id: string;
  title: string;
  course: string;
  due: string;
  dueAt: number | null;
  kind: string;
  firstSeen: number;
  lastSeen: number;
  prevDue?: string; // what it said before it moved
  movedAt?: number;
  warned: Partial<Record<Warn, number>>;
  /** Turned in / posted, as D2L last said (true / false; missing = it didn't say). Only trusted until
   *  doneAt + DONE_TRUSTED_MS: read it through doneNow(). */
  done?: boolean;
  /** When D2L last confirmed `done`. */
  doneAt?: number;
  /** Each source that lists it ("d2l", "feed") and when it last did. A source that stops listing it removes itself;
   *  the item is dropped only when no source lists it any more. */
  sources?: Record<string, number>;
  /** D2L lists it, but its turn-in status was still being read when the last scan answered (a quick voice ask): when
   *  that was. Until a scan lists it again it is never listed, counted or warned about (nothing is stated as due
   *  without its status). */
  unsure?: number;
  /** Already in D2L when Milo first saw it (the first scan, an item that only now came into the scanned range, or the
   *  first scan of a radar saved before `covered` existed): never news, on the card or out loud. */
  seeded?: true;
  /** Really added in D2L since an earlier scan (not `seeded`): set when it first came in. With `seeded`, it says
   *  outright whether the card's NEW badge applies, so a "new" alert at the very ms it came in never hides it. Items
   *  saved before this existed have neither, and fall back to the old rule (warned "new" the moment it was seen). */
  added?: true;
};
/** `turnedIn`: what D2L said is turned in (posted in, taken), by keyOf, with its due time and when D2L last said so.
 *  Saved with the radar, so after a restart a scan that couldn't read turn-in status never brings one back as due or
 *  new. A scan that reads it as not turned in (a submission taken back) clears it. */
export type Radar = { items: RadarItem[]; scans: number; lastScan: number; turnedIn?: Record<string, TurnedInMark>; covered?: Record<string, { from: number; to: number }> };
/** One item D2L said is turned in: its due time, when D2L said so, and (since round 6) its title and class, so the same
 *  item from another source (a feed that spells the class differently) is matched the way the radar matches items. */
export type TurnedInMark = { dueAt: number | null; at: number; title?: string; course?: string };
/** What a scan's source says it covers: the date range it lists in full, the items in it D2L said are turned in, and
 *  (`checking`) the items in it whose status was still being read: kept, never listed, never news. */
export type Covers = { from: number; to: number; turnedIn?: { title: string; course: string; due_iso?: string }[]; checking?: { title: string; course: string; due_iso?: string }[] };
export type Alert = { item: RadarItem; why: Warn[] };

export const emptyRadar = (): Radar => ({ items: [], scans: 0, lastScan: 0 });
const HOUR = 3600e3;
const DAY = 24 * HOUR;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const keyOf = (course: string, title: string, dueIso?: string) => `${norm(course)}|${norm(title)}${dueIso ? `@${dueIso.slice(0, 10)}` : ""}`;

/** "2026-11-21T23:59" (local time) -> ms. */
export function parseDue(iso?: string): number | null {
  const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59);
  return isNaN(d.getTime()) ? null : d.getTime();
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
/** Calendar days from today to the due date (0 = today, 1 = tomorrow), in the Mac's zone, by the class store's
 *  one rule (lms/when.ts dayOffset): due at exactly 12:00 AM belongs to the night before. */
export const daysUntil = (dueAt: number, now: number, tz = localZone()) => dayOffset(dueAt, now, tz);

/** Two titles are the same assignment if they share most of their words (D2L sometimes adds "(Due …)", "Submission", etc.). */
function similar(a: string, b: string) {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 1));
  const B = new Set(norm(b).split(" ").filter((w) => w.length > 1));
  if (!A.size || !B.size) return false;
  let both = 0;
  A.forEach((w) => B.has(w) && both++);
  return both / Math.min(A.size, B.size) >= 0.75;
}

/** Same class, however it was written: "Org Behavior & Strategy" = "Organizational Behavior and Strategy". (pure) */
export function sameCourse(a: string, b: string): boolean {
  const words = (x: string) => norm(x.replace(/&/g, " and ")).split(" ").filter((w) => w && !/^(and|of|the|to|in|intro|introduction)$/.test(w));
  const A = words(a);
  const B = words(b);
  if (!A.length || !B.length) return !A.length && !B.length;
  if (A.join(" ") === B.join(" ")) return true;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  // every word of the shorter name starts a word of the longer one ("org" -> "organizational", "bio" -> "biology")
  const pre = (w: string, l: string) => {
    let i = 0;
    while (i < w.length && i < l.length && w[i] === l[i]) i++;
    return i >= Math.min(4, w.length, l.length) && i >= 3;
  };
  return short.every((w) => w.length >= 3 && long.some((l) => pre(w, l)));
}
type Ident = { course: string; title: string; dueAt: number | null };
/** Same name in the same class, whatever the date. (pure) */
function sameName(x: Ident, y: Ident) {
  if (!similar(x.title, y.title)) return false;
  if (sameCourse(x.course, y.course)) return true;
  // the class written as a code on one side ("MANA 30253"): same title, due the very same minute
  return x.dueAt != null && x.dueAt === y.dueAt && norm(x.title) === norm(y.title);
}
/** One assignment seen twice: same name, and due within SAME_ITEM_MS (a weekly repeat is another item). (pure) */
function sameItem(x: Ident, y: Ident) {
  const near = x.dueAt == null || y.dueAt == null || Math.abs(x.dueAt - y.dueAt) <= SAME_ITEM_MS;
  return near && sameName(x, y);
}
/** The turned-in marks that name this item: its own key, or (a mark with its title and class) the same item as the
 *  radar matches items, so a source that spells the class differently ("Fundamentals of Accounting 030 (Ledgerman)")
 *  still matches. The loose match needs the same title and both due times (never "Quiz 1" for "Quiz 2", never a weekly
 *  repeat). */
function turnedInKeys(marks: Record<string, TurnedInMark>, x: Ident, key: string): string[] {
  return Object.entries(marks)
    .filter(([k, v]) => k === key || (!!v.title && v.dueAt != null && x.dueAt != null && norm(v.title) === norm(x.title) && sameItem({ course: v.course ?? "", title: v.title, dueAt: v.dueAt }, x)))
    .map(([k]) => k);
}
/** Fold copies of the same assignment into one (keeps the most recently seen version's wording). (pure) */
export function dedupe(list: RadarItem[]): RadarItem[] {
  const items = list.map((x) => ({ ...x, warned: { ...x.warned } }));
  const out: RadarItem[] = [];
  for (const x of [...items].sort((a, b) => b.lastSeen - a.lastSeen)) {
    const twin = out.find((y) => sameItem(x, y));
    if (!twin) out.push(x);
    else {
      twin.firstSeen = Math.min(twin.firstSeen, x.firstSeen);
      twin.warned = { ...x.warned, ...twin.warned }; // never warn twice for one thing
      twin.sources = { ...x.sources, ...twin.sources };
      if (twin.dueAt == null) twin.dueAt = x.dueAt;
    }
  }
  return items.filter((x) => out.includes(x));
}

/** Listed and counted (not waiting on its turn-in status). (pure) */
const sure = (x: Pick<RadarItem, "unsure">) => x.unsure == null;
/** What can be listed, counted and warned about: everything but items still waiting on their status. (pure) */
export const shown = (items: RadarItem[]): RadarItem[] => items.filter(sure);

/** Turn-in status right now: what D2L said, if it said so within DONE_TRUSTED_MS; otherwise unknown. (pure) */
export const doneNow = (x: Pick<RadarItem, "done" | "doneAt">, now: number): boolean | undefined =>
  x.done !== undefined && x.doneAt != null && now - x.doneAt <= DONE_TRUSTED_MS ? x.done : undefined;

/** D2L's own due list (main's dueRead, source "d2l") listed it within DONE_TRUSTED_MS. That list already applies the
 *  past-due rule itself: past-due work not known to be turned in is listed for a week (a failed status read never
 *  hides real overdue work), and work D2L ever said was turned in is never listed. (pure) */
const listedByD2l = (x: Pick<RadarItem, "sources">, now: number) => x.sources?.d2l != null && now - x.sources.d2l <= DONE_TRUSTED_MS;
/** Turn-in status for how long past-due work stays shown (PAST_SHOWN): what D2L said within DONE_TRUSTED_MS, else
 *  "not turned in yet" while D2L's own due list still lists it, else unknown. Only for the window: the words ("not
 *  turned in yet" / "I couldn't check") still come from doneNow. (pure) */
const pastKnown = (x: Pick<RadarItem, "done" | "doneAt" | "sources">, now: number): boolean | undefined => {
  const d = doneNow(x, now);
  return d !== undefined ? d : listedByD2l(x, now) ? false : undefined;
};

/** Fold one scan into what Milo already knows. `via` names the source; `covers` is the date range that source lists
 *  in full (D2L's calendar: yesterday through 60 days out; a calendar feed: everything). An item that source listed
 *  before, dated inside that range, and no longer lists is dropped. Turn-in status is taken only from items the
 *  scan `checked`, stamped with the time. */
export function mergeScan(r: Radar, scan: ScanItem[], now: number, opts: { via?: string; covers?: Covers } = {}): Radar {
  const first = r.scans === 0;
  // turned in, as D2L said: kept until two weeks past due; a scan that read it as not turned in clears it
  const turnedIn: NonNullable<Radar["turnedIn"]> = {};
  for (const [k, v] of Object.entries(r.turnedIn ?? {})) if (v && (v.dueAt == null ? now - v.at < 30 * DAY : v.dueAt > now - 14 * DAY)) turnedIn[k] = v;
  for (const t of opts.covers?.turnedIn ?? []) if (t && t.title) turnedIn[keyOf(t.course, t.title, t.due_iso)] = { dueAt: parseDue(t.due_iso), at: now, title: t.title, course: t.course };
  for (const s of scan)
    if (s && s.title && s.checked && s.done === false)
      for (const k of turnedInKeys(turnedIn, { course: s.course, title: s.title, dueAt: parseDue(s.due_iso) }, keyOf(s.course, s.title, s.due_iso))) delete turnedIn[k];
  const isTurnedIn = (x: Ident, key: string) => turnedInKeys(turnedIn, x, key).length > 0;
  // a scan that couldn't read an item's status (the feed, a page read) doesn't bring back what D2L said was turned in,
  // however it spells the class
  scan = scan.filter((s) => !(s && s.title && !s.checked && isTurnedIn({ course: s.course, title: s.title, dueAt: parseDue(s.due_iso) }, keyOf(s.course, s.title, s.due_iso))));
  const items = r.items.map((x) => ({ ...x, warned: { ...x.warned }, ...(x.sources ? { sources: { ...x.sources } } : {}) }));
  const via = opts.via;
  const cv = opts.covers;
  const inCover = (x: RadarItem) => !!cv && x.dueAt != null && x.dueAt >= cv.from && x.dueAt <= cv.to;
  // a scan that comes back empty, or far smaller than what this source listed before, failed: it never drops anything
  const before = via ? items.filter((x) => x.sources?.[via] != null && inCover(x)).length : 0;
  // items whose status D2L was still reading: kept apart (below), never listed as due or news from this scan
  const checkKeys = new Set((cv?.checking ?? []).filter((c) => c && c.title).map((c) => keyOf(c.course, c.title, c.due_iso)));
  const held = new Map(scan.filter((s) => s && s.title && checkKeys.has(keyOf(s.course, s.title, s.due_iso))).map((s) => [keyOf(s.course, s.title, s.due_iso), s]));
  const list = scan.filter((s) => s && s.title && !checkKeys.has(keyOf(s.course, s.title, s.due_iso))).map((s) => ({ s, dueAt: parseDue(s.due_iso) }));
  const listed = list.length + checkKeys.size;
  const trusted = !!via && !!cv && listed > 0 && !(before >= 4 && listed < before * 0.5);
  // an item that comes into the range only now (due just past what the last scan covered) was always there: not news
  const prev = via ? r.covered?.[via] : undefined;
  // a radar that has scanned before but never saved this source's range (saved before `covered` existed): this scan
  // can't tell an item really added from one only now in range, so it seeds what it finds (no "New in D2L" from it)
  const rangeUnknown = !first && !!via && !!cv && !prev;
  const wasOutside = (dueAt: number | null) => rangeUnknown || (!!prev && !!cv && dueAt != null && (dueAt < prev.from || dueAt > prev.to));
  // 1) the same item (same name, due within 2 hours); 2) a future item whose date moved
  const claimed = new Map<(typeof list)[number], RadarItem>();
  const taken = new Set<RadarItem>();
  for (const e of list) {
    const id = keyOf(e.s.course, e.s.title, e.s.due_iso);
    const old = items.find((x) => !taken.has(x) && x.id === id) ?? items.find((x) => !taken.has(x) && sameItem(x, { course: e.s.course, title: e.s.title, dueAt: e.dueAt }));
    if (old) {
      claimed.set(e, old);
      taken.add(old);
    }
  }
  for (const e of list) {
    if (claimed.has(e)) continue;
    const old = items.find((x) => !taken.has(x) && (x.dueAt == null || x.dueAt >= now) && sameName(x, { course: e.s.course, title: e.s.title, dueAt: e.dueAt }));
    if (old) {
      claimed.set(e, old);
      taken.add(old);
    }
  }
  for (const e of list) {
    const { s, dueAt } = e;
    const old = claimed.get(e);
    if (!old) {
      items.push({
        id: keyOf(s.course, s.title, s.due_iso),
        title: s.title,
        course: s.course,
        due: s.due,
        dueAt,
        kind: s.kind || "assignment",
        ...(s.checked && s.done !== undefined ? { done: s.done, doneAt: now } : {}),
        ...(via ? { sources: { [via]: now } } : {}),
        firstSeen: now,
        lastSeen: now,
        // the very first scan is "what's already there", not news; so is an item that only now came into range
        ...(first || wasOutside(dueAt) ? { warned: { new: now }, seeded: true as const } : { warned: {}, added: true as const }),
      });
      taken.add(items[items.length - 1]);
      continue;
    }
    if (via) old.sources = { ...old.sources, [via]: now };
    old.lastSeen = now;
    // only D2L (the source that left it unsure) settles its status: a feed lists it but never says if it's turned in
    if (via == null || via === "d2l") delete old.unsure;
    if (s.checked) {
      if (s.done === undefined) delete old.done;
      else old.done = s.done;
      old.doneAt = now;
    }
    old.title = s.title;
    old.course = s.course || old.course; // the newest source's spelling of the class
    if (dueAt != null && old.dueAt != null && Math.abs(dueAt - old.dueAt) > 30 * 60e3) {
      old.prevDue = old.due;
      old.movedAt = now;
      delete old.warned.moved;
      // a new date means the countdown starts over
      if (dueAt > old.dueAt) {
        delete old.warned.d3;
        delete old.warned.d1;
        delete old.warned.today;
      }
    }
    if (dueAt != null) old.dueAt = dueAt;
    old.due = s.due || old.due;
    old.id = keyOf(old.course, old.title, s.due_iso);
  }
  // still listed by D2L but its status was being read: kept (never dropped, never news), not listed until a scan
  // lists it again
  for (const c of cv?.checking ?? []) {
    if (!c || !c.title) continue;
    const dueAt = parseDue(c.due_iso);
    const id = keyOf(c.course, c.title, c.due_iso);
    const old = items.find((x) => !taken.has(x) && x.id === id) ?? items.find((x) => !taken.has(x) && sameItem(x, { course: c.course, title: c.title, dueAt }));
    if (old) {
      taken.add(old);
      if (via) old.sources = { ...old.sources, [via]: now };
      old.lastSeen = now;
      old.unsure = now;
      continue;
    }
    const s = held.get(id);
    items.push({
      id,
      title: c.title,
      course: c.course,
      due: s?.due || c.due_iso || "",
      dueAt,
      kind: s?.kind || "assignment",
      ...(via ? { sources: { [via]: now } } : {}),
      firstSeen: now,
      lastSeen: now,
      unsure: now,
      ...(first || wasOutside(dueAt) ? { warned: { new: now }, seeded: true as const } : { warned: {}, added: true as const }),
    });
    taken.add(items[items.length - 1]);
  }
  // this source stopped listing it (a trusted scan, in the dates it covers): it no longer counts as a source;
  // dropped only when no source lists it any more
  if (trusted && via)
    for (const x of items)
      if (!taken.has(x) && x.sources?.[via] != null && inCover(x)) {
        const { [via]: _gone, ...rest } = x.sources;
        x.sources = rest;
      }
  // D2L said it is turned in: gone from the radar whatever other source (the feed) still lists it
  const dropped = (x: RadarItem) => (!!x.sources && Object.keys(x.sources).length === 0) || isTurnedIn(x, x.id);
  // forget what no source lists, things not seen for 2 weeks, and past due beyond the shared rule
  const kept = dedupe(items.filter((x) => !dropped(x))).filter((x) =>
    x.dueAt == null ? now - x.lastSeen < 14 * DAY : x.dueAt > now - (pastKnown(x, now) === false ? PAST_SHOWN.notTurnedIn : PAST_SHOWN.unknown)
  );
  // the range this source listed in full, so the next scan can tell an item really added from one only now in range
  const covered = { ...r.covered, ...(trusted && via && cv && isFinite(cv.from) && isFinite(cv.to) ? { [via]: { from: cv.from, to: cv.to } } : {}) };
  return { items: kept, scans: r.scans + 1, lastScan: now, ...(Object.keys(turnedIn).length ? { turnedIn } : {}), ...(Object.keys(covered).length ? { covered } : {}) };
}

/** What Milo should warn about right now (each item once per reason). Soonest first. */
export function pendingAlerts(r: Radar, now: number): Alert[] {
  const out: Alert[] = [];
  for (const x of dedupe(r.items)) {
    if (!sure(x)) continue; // its status is still being read: nothing is said about it yet
    if (doneNow(x, now) || (x.dueAt != null && x.dueAt < now)) continue; // turned in, or past due: nothing to warn about
    const why: Warn[] = [];
    if (!x.warned.new && now - x.firstSeen < 3 * DAY) why.push("new");
    if (x.movedAt && !x.warned.moved) why.push("moved");
    if (x.dueAt != null) {
      const days = daysUntil(x.dueAt, now);
      const hour = new Date(now).getHours();
      if (days === 0 && hour >= 8 && !x.warned.today) why.push("today");
      else if (days === 1 && !x.warned.d1 && !x.warned.today) why.push("d1");
      else if (days >= 2 && days <= 3 && !x.warned.d3 && !x.warned.d1 && !x.warned.today) why.push("d3");
    }
    if (why.length) out.push({ item: x, why });
  }
  return out.sort((a, b) => (a.item.dueAt ?? Infinity) - (b.item.dueAt ?? Infinity));
}

/** "NEW" on the card: the same rule as the "new" alert. Only an item really added in D2L since an earlier scan (seen
 *  in the last 3 days, after the first scan), never one that was already there: the first scan's items, or one that
 *  only came into the scanned range (seeded, or, in a radar saved before `seeded` existed, warned "new" the moment it
 *  was first seen). "MOVED" for 3 days after its date changed. (pure) */
export function cardBadges(r: Radar, x: RadarItem, now: number): Warn[] {
  const w: Warn[] = [];
  const already = !!x.seeded || (!x.added && x.warned.new === x.firstSeen);
  if (r.scans > 1 && !already && now - x.firstSeen < 3 * DAY) w.push("new");
  if (x.movedAt && now - x.movedAt < 3 * DAY) w.push("moved");
  return w;
}

/** After warning: remember it, so it's never said twice. A closer warning also covers the farther ones. */
export function markWarned(r: Radar, alerts: Alert[], now: number): Radar {
  const ids = new Map(alerts.map((a) => [a.item.id, a.why]));
  return {
    ...r,
    items: r.items.map((x) => {
      const why = ids.get(x.id);
      if (!why) return x;
      const w = { ...x.warned };
      for (const k of why) w[k] = now;
      if (why.includes("today")) w.d1 = w.d1 ?? now;
      if (why.includes("today") || why.includes("d1")) w.d3 = w.d3 ?? now;
      if (x.dueAt != null) {
        // a "new" or "moved" alert already said when it's due: don't repeat the same countdown
        const days = daysUntil(x.dueAt, now);
        if (days === 1) w.d1 = w.d1 ?? now;
        if (days >= 1 && days <= 3) w.d3 = w.d3 ?? now;
      }
      return { ...x, warned: w };
    }),
  };
}

/** One alert check: the alerts to show now (at most `max`, soonest first) and the radar with ONLY those marked
 *  warned, so whatever didn't fit stays pending for the next check (a crunch night never loses a warning). (pure) */
export function alertBatch(r: Radar, now: number, max: number): { shown: Alert[]; radar: Radar } {
  const shown = pendingAlerts(r, now).slice(0, Math.max(0, max));
  return { shown, radar: shown.length ? markWarned(r, shown, now) : r };
}

/** Coming up and not turned in, soonest first. range: days ahead (Infinity = everything). */
export function upcoming(r: Radar, now: number, range = Infinity): RadarItem[] {
  return dedupe(r.items)
    .filter((x) => sure(x) && !doneNow(x, now) && (x.dueAt == null || (x.dueAt >= now - HOUR && daysUntil(x.dueAt, now) <= range)))
    .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
}

/** "today at 11:59 PM", "tonight at midnight", "tomorrow at 9:00 AM", "Friday", "Nov 28": the class store's words
 *  (lms/when.ts dueText) for today, tomorrow and anything due at midnight; the weekday or date further out. */
export function whenText(dueAt: number | null, now: number, fallback = "", tz = localZone()): string {
  if (dueAt == null) return fallback;
  const days = daysUntil(dueAt, now, tz);
  const words = dueText(dueAt, now, tz);
  if (days >= -1 && days <= 1) return words;
  if (/ at midnight$/.test(words)) return words; // "Friday at midnight": never a bare day that reads as the next one
  if (days > 1 && days < 7) return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, weekday: "long" });
  return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}
/** Short chip: "Today", "Tomorrow", "3 days", "Nov 28". */
export function chipText(dueAt: number | null, now: number, fallback = "", tz = localZone()): string {
  if (dueAt == null) return fallback || "No date";
  const days = daysUntil(dueAt, now, tz);
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 7) return `${days} days`;
  return new Date(dueAt).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric" });
}

/** What Milo says when he warns. One item: specific. Several: the most urgent, plus a count. */
export function alertLine(alerts: Alert[], now: number): string {
  if (!alerts.length) return "";
  const a = alerts[0];
  const x = a.item;
  const name = `${x.title}${x.course ? ` for ${x.course}` : ""}`;
  const when = whenText(x.dueAt, now, x.due);
  let one: string;
  if (a.why.includes("moved")) one = `Heads up: ${name} moved to ${when}${x.prevDue ? `, it used to be ${x.prevDue}` : ""}.`;
  else if (a.why.includes("today")) one = `Heads up: ${name} is due ${when}.`;
  else if (a.why.includes("d1")) one = `Heads up: ${name} is due ${when}.`;
  else if (a.why.includes("new")) one = `New in D2L: ${name}, due ${when || "soon"}.`;
  else one = `Heads up: ${name} is due ${when}.`;
  const more = alerts.length - 1;
  return `${one}${more ? ` Plus ${more} more coming up.` : ""} Want to start it?`;
}

/** "What's due today / tomorrow / this week": the whole list (never cut short, so the count is the real count).
 *  days 0 = the rest of today, 1 = tomorrow only (never today's things), 7 = now through 7 days out. (pure) */
export function listDue(r: Radar, now: number, days: number, tz = localZone()): RadarItem[] {
  const w = windowForDays(days);
  if (w === "all") return upcoming(r, now, days);
  const win = windowOf(w, now, tz); // the class store's own window, so this count is the store's count
  return upcoming(r, now).filter((x) => inWindow(x.dueAt, win));
}
/** Past due and still shown by the class store's rule (PAST_SHOWN): not turned in (or still listed by D2L's own due
 *  list, which shows past-due work not known turned in for a week), the last 7 days; unknown, the last day. (pure) */
export function pastDue(r: Radar, now: number): RadarItem[] {
  return dedupe(r.items)
    .filter((x) => sure(x) && x.dueAt != null && stillShown(x.dueAt, pastKnown(x, now), now))
    .sort((a, b) => a.dueAt! - b.dueAt!);
}
/** The spoken line for that list: the full count, then the first one, then anything just past due. `pending`: items
 *  whose turn-in status is still being read (not in the list): "I'm still checking N more"; with `unread`, nothing
 *  more is coming for them (a read that failed): "I couldn't check N more yet." (pure) */
export function listLine(items: RadarItem[], days: number, now: number, past: RadarItem[] = [], pending = 0, unread = false): string {
  const late = past.length ? ` Also past due: ${past[0].title}${past.length > 1 ? ` and ${past.length - 1} more` : ""}${past.every((x) => doneNow(x, now) === false) ? ", not turned in yet" : ", I couldn't check if you turned it in"}.` : "";
  const more = pending > 0 ? (unread ? ` I couldn't check ${pending} more yet. Ask me again in a minute.` : ` I'm still checking ${pending} more.`) : "";
  return listLineOnly(items, days, now, pending > 0) + late + more;
}
const rangeWords = (days: number) => (days <= 0 ? "today" : days === 1 ? "tomorrow" : days <= 7 ? "this week" : days <= 14 ? "in the next two weeks" : "coming up");
/** While some items' status is still being read (`checking`), the count would be wrong and "Nothing due" or "all
 *  caught up" could be false: the line names only the first known item, never a count. (pure) */
function listLineOnly(items: RadarItem[], days: number, now: number, checking = false): string {
  const range = rangeWords(days);
  const x = items[0];
  if (checking) {
    if (!x) return `I don't have the full list ${range === "coming up" ? "yet" : `for ${range} yet`}.`;
    return `First up so far: ${x.title}${x.course ? ` for ${x.course}` : ""}, due ${whenText(x.dueAt, now, x.due)}.`;
  }
  if (!x) return `Nothing due ${range}. You're all caught up.`;
  return `${items.length === 1 ? "One thing" : `${items.length} things`} ${range === "tomorrow" ? "due tomorrow" : range}. First up: ${x.title}${x.course ? ` for ${x.course}` : ""}, due ${whenText(x.dueAt, now, x.due)}.`;
}
/** Items in the list's range whose turn-in status was still being read when the last scan answered (`unsure`, kept
 *  across a restart): due in the window, or (for a week or less) past due and still shown. Each is counted as
 *  pending, so no line states a count, "Nothing due" or "all caught up" while one is unknown. (pure) */
export function unsureIn(r: Radar, now: number, days: number, tz = localZone()): RadarItem[] {
  const open = dedupe(r.items).filter((x) => !sure(x) && !doneNow(x, now));
  const w = windowForDays(days);
  const ahead = (x: RadarItem) => {
    if (x.dueAt == null) return w === "all";
    if (x.dueAt < now - HOUR) return false;
    return w === "all" ? daysUntil(x.dueAt, now, tz) <= days : inWindow(x.dueAt, windowOf(w, now, tz));
  };
  const late = (x: RadarItem) => days <= 7 && x.dueAt != null && x.dueAt < now && stillShown(x.dueAt, pastKnown(x, now), now);
  return open.filter((x) => ahead(x) || late(x));
}
/** The one spoken line for the radar's list ("what's due this week", the last list "from my last check", the full
 *  list when it lands): the known items, past due (a week or less), and every unsure item in range as "I'm still
 *  checking N more". (pure) */
export function dueLine(r: Radar, now: number, days: number, tz = localZone()): string {
  return listLine(listDue(r, now, days, tz), days, now, days <= 7 ? pastDue(r, now) : [], unsureIn(r, now, days, tz).length);
}

/** The morning brief, from D2L's due list (main's dueRead items): this week's work and the past-due work, the same
 *  lists the voice gives ("what's due this week": listDue(…, 7), "Also past due": pastDue), and the line said.
 *  `week` and `pastDue` are the items as given (with their due_iso), soonest first. `pending`: items D2L's list left
 *  out because their status couldn't be read (main's `pending`): the line never states a count, "Nothing due" or
 *  "all caught up" then. (pure) */
export function morningBrief<T extends ScanItem>(items: T[], now: number, opts: { via?: string; pending?: number } = {}): { week: T[]; pastDue: T[]; spoken: string } {
  const via = opts.via ?? "d2l";
  const r = mergeScan(emptyRadar(), items, now, { via, covers: { from: now - DAY, to: now + 60 * DAY } });
  const week = listDue(r, now, 7);
  const past = pastDue(r, now);
  const byId = new Map(items.filter((s) => s && s.title).map((s) => [keyOf(s.course, s.title, s.due_iso), s]));
  const back = (xs: RadarItem[]) => xs.map((x) => byId.get(x.id)).filter((s): s is T => !!s);
  const pending = Math.max(0, opts.pending ?? 0);
  return { week: back(week), pastDue: back(past), spoken: week.length || past.length || pending ? listLine(week, 7, now, past, pending, true) : "" };
}

// ---------- a spoken "what's due" while D2L answers ----------
/** After "D2L is slow": the second line by this long from the ask's start, and the end (the last list, or "I couldn't
 *  reach D2L") by this long. Never silent more than ~8 s after a spoken line, never left thinking. */
export const ASK_STILL_MS = 9000;
export const ASK_END_MS = 14000;
export const SLOW_LINE = "D2L is slow right now. I'll show you as soon as it answers.";
export const STILL_LINE = "Still waiting on D2L.";
export const UNREACHABLE_LINE = "I couldn't reach D2L right now. Ask me again in a minute.";
export const lastCheckLine = (list: string) => `I couldn't reach D2L just now, so this is from my last check. ${list}`;
export type RadarAskOut = { say(line: string): void; thinking(on: boolean): void; lastList(): string | null };
export type RadarAskHandle = { slow(): void; landed(line: string | null): void; moved(): void; progress(): void };
export const CHECKING_LINE = "Checking D2L.";
/** main's answer to a spoken "what's due" (milo:d2l-due), as the ask should take it: "list" (it landed, whole),
 *  "pending" (it landed with items whose status is still being read: wait for the full list, like "slow"), "slow" (D2L
 *  hasn't answered yet: the read goes on), "failed" (a D2L error: end the ask now with the last list or "I couldn't
 *  reach D2L"), "signin" (only a real sign-in problem leaves the ask's clock). (pure) */
export function askOutcome(r: { ok: boolean; signin?: boolean; timeout?: boolean; text?: string; pending?: number }): "list" | "pending" | "slow" | "failed" | "signin" {
  // answered, but some items' status is still being read: never spoken as a list (the count could be wrong); the ask
  // waits like "slow" and the full list ("milo:d2l-due-later") is spoken through it, if it is still live
  if (r.ok) return (r.pending ?? 0) > 0 ? "pending" : "list";
  if (r.signin === true) return "signin";
  if (r.timeout) return "slow";
  return "failed";
}
/** One spoken ask, made the moment it starts. slow(): main said "D2L is slow" (say so now; then "Still waiting" and,
 *  if nothing lands, the last list "from my last check" or "I couldn't reach D2L right now", on a fixed clock).
 *  landed(line): the read came back (the list line, or null if it failed). moved(): the conversation moved on (end
 *  silently). After it ends, nothing more is said for this ask. (timers only; no I/O) */
export function radarAsk(out: RadarAskOut): RadarAskHandle {
  const t0 = Date.now();
  let over = false;
  let thinking = false;
  let checking = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const think = (on: boolean) => {
    if (thinking === on) return;
    thinking = on;
    out.thinking(on);
  };
  const finish = (line: string | null) => {
    if (over) return;
    over = true;
    for (const t of timers) clearTimeout(t);
    think(false);
    if (line) out.say(line);
  };
  const fallback = () => {
    const last = out.lastList();
    return last ? lastCheckLine(last) : UNREACHABLE_LINE;
  };
  return {
    slow() {
      if (over || timers.length) return;
      out.say(SLOW_LINE);
      think(true);
      const at = (ms: number) => Math.max(0, t0 + ms - Date.now());
      const still = Math.max(at(ASK_STILL_MS), 3000);
      timers.push(setTimeout(() => !over && out.say(STILL_LINE), still));
      timers.push(setTimeout(() => finish(fallback()), Math.max(at(ASK_END_MS), still + 4000)));
    },
    landed(line) {
      if (over) return;
      finish(line ?? fallback());
    },
    moved() {
      finish(null);
    },
    progress() {
      // "Checking D2L." once, and only while the ask is live
      if (over || checking) return;
      checking = true;
      out.say(CHECKING_LINE);
    },
  };
}
