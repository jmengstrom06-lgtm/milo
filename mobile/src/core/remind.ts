// Reminders on the phone itself: nothing goes through a server. Off until they turn them on. The class and the title are only on the
// lock screen when they chose that; else a reminder says that something is due, and no more.
import { native } from "../mac/native";
import { log } from "../mac/blackbox";
import type { DueAll, Remind, Say } from "./api";
import { alike, box } from "./box";
import { keys } from "./store";

export const OFF: Remind = { on: false, before: 24, study: false, names: false };
export const remind = box<Remind>(OFF, alike);
const MOST = 50; // (an iPhone keeps 64 for an app)
export type Ring = { at: number; title: string; body: string };
/** What to say, and when. Pure (tests/phoneRemind.test.ts). */
export function rings(d: DueAll, r: Remind, now: number): Ring[] {
  if (!r.on) return [];
  const when = (h: number) => (h >= 48 ? `in ${Math.round(h / 24)} days` : h >= 20 ? "tomorrow" : h > 1 ? `in ${h} hours` : h === 1 ? "in an hour" : "now"), by = new Map<number, { title: string; course: string; allDay?: boolean }[]>();
  for (const x of d.items) {
    if (x.done || !x.due) continue;
    // (a day with no time is due at its end: a reminder at midnight helps nobody, so it is that evening's hour the day before)
    const due = Date.parse(x.due), at = x.allDay ? new Date(due - r.before * 3600e3).setHours(18, 0, 0, 0) : due - r.before * 3600e3;
    if (at > now + 60e3) by.set(at, [...(by.get(at) ?? []), x]);
  }
  return [...by].sort(([a], [b]) => a - b).slice(0, MOST).map(([at, l]) => ({ at, title: r.names ? (l.length === 1 ? l[0].title.slice(0, 100) : `${l.length} things are due ${when(r.before)}`) : `${l.length === 1 ? "Something is" : `${l.length} things are`} due ${when(r.before)}`, body: r.names ? (l.length === 1 ? `Due ${when(r.before)}${l[0].course ? `, ${l[0].course}` : ""}` : l.map((x) => x.title).join(", ").slice(0, 170)) : "Open Aevos to see it." }));
}
let last = "", line: Promise<unknown> = Promise.resolve();
/** Set them again: something about the dates changed. */
export function reset(d: DueAll, toStudy: number): Promise<void> {
  const n = native.reminders, l = rings(d, remind.get(), Date.now()), r = remind.get(), key = JSON.stringify([l, r.on && r.study && toStudy > 0]);
  if (!n || key === last) return Promise.resolve();
  last = key;
  const run = line.then(async () => {
    await n.cancelAllScheduledNotificationsAsync();
    for (const x of l) await n.scheduleNotificationAsync({ content: { title: x.title, body: x.body, sound: true }, trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: x.at } });
    if (r.on && r.study && toStudy > 0) await n.scheduleNotificationAsync({ content: { title: "Ten minutes of review?", body: "A few things are ready to go over.", sound: true }, trigger: { type: n.SchedulableTriggerInputTypes.DAILY, hour: 17, minute: 0 } });
  }).catch((e) => { last = ""; log("remind", "failed", { error: (e as Error).message }); });
  line = run;
  return run;
}
export async function setRemind(r: Remind, d: DueAll, toStudy: number): Promise<Say> {
  if (r.on) {
    const n = native.reminders;
    if (!n) return { ok: false, text: "Reminders work in the iPhone app, not on this page." };
    const p = await n.getPermissionsAsync().then((x) => (x.granted || !x.canAskAgain ? x : n.requestPermissionsAsync())).catch(() => null);
    if (!p?.granted) return { ok: false, text: "Your iPhone doesn't let Aevos send notifications. Turn them on in the iPhone's Settings, Aevos, Notifications." };
  }
  keys.set("remind", JSON.stringify(r));
  remind.set(r);
  await reset(d, toStudy);
  return { ok: true };
}
export function start(): void {
  try { const r = JSON.parse(keys.get("remind") ?? "null") as Partial<Remind> | null; if (r) remind.set({ on: r.on === true, before: Math.min(168, Math.max(0, Number(r.before) || 0)), study: r.study === true, names: r.names === true }); } catch { /* off */ }
  native.reminders?.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
}
