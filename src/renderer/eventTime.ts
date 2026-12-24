// "Yes, at 8" when he proposed 7: the day and time a yes names, against the event he read out. Pure, no AI. What it
// can't read for sure it says so ("ask"), and he asks: the event never goes in at a time the student changed.
import { dueText } from "../main/lms/when";

export type CalEvent = { title: string; start: string; end?: string; where?: string };
/** same = the proposed day and time again; new = one clear other one (`line` asks with it); ask = a change that isn't clear. */
export type NewTime = { kind: "same" } | { kind: "new"; ev: CalEvent; line: string } | { kind: "ask"; line: string };

const ASK_TIME: NewTime = { kind: "ask", line: "What time should I put it at?" };
const ASK_DAY: NewTime = { kind: "ask", line: "Which day should I put it on?" };
const HOURS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const MINUTES: Record<string, number> = { "oh 5": 5, "10": 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const NTH = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The words with every time written in digits ("half past seven" -> "7:30"), and numbers that are no time taken out. */
function digits(text: string): string {
  const hour = HOURS.slice(1).join("|");
  const n = (w: string) => String(HOURS.includes(w) ? HOURS.indexOf(w) + 1 : w);
  const two = (m: number) => String(m).padStart(2, "0");
  return ` ${text.toLowerCase()} `
    .replace(/[’‘]/g, "'")
    .replace(/(\d)\.(\d\d)(?!\d)/g, "$1:$2")
    .replace(/\b([ap])\.?\s?m\b\.?/g, "$1m")
    .replace(/(\d)([ap])m?\b/g, "$1 $2m")
    .replace(/[^a-z0-9:'/]+/g, " ")
    .replace(/ o'?\s?clock\b/g, "")
    .replace(new RegExp(`\\b(the|${MONTHS.join("|")}) (twenty |thirty )?(${NTH.join("|")}|thirtieth)\\b(?! one\\b)`, "g"), (_m, the: string, tens: string | undefined, w: string) => `${the} ${(tens === "twenty " ? 20 : tens ? 30 : 0) + (w === "thirtieth" ? 30 : NTH.indexOf(w) + 1)}th`)
    .replace(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) ?ish\b/g, "$1")
    .replace(/\bfor (?:about |like )?(?:an?|half an|\d+|\w+) (?:and a half )?(?:hours?|minutes?|mins?)\b(?: and a half)?/g, " ")
    .replace(/\b(?:room|chapter|section|exam|quiz|test|lab|unit|floor|hall|page|part|number|question|step) \d+\b|\b\d+ (?:people|friends|persons|of (?:us|them))\b/g, " ")
    .replace(/\b(at|by|around|about|past|to|till) one\b/g, "$1 1")
    .replace(/\bone (?=(?:[ap]m|thirty|fifteen|forty|tonight|tomorrow)\b)/g, "1 ")
    .replace(new RegExp(`\\b(?:${hour})\\b`, "g"), n)
    .replace(/\b(\d{1,2}) (oh 5|10|fifteen|twenty|thirty|forty|fifty)(?: (5))?\b/g, (_m, h: string, t: string, five?: string) => `${h}:${two(MINUTES[t] + (five ? 5 : 0))}`)
    .replace(/\bhalf past (\d{1,2})\b/g, "$1:30")
    .replace(/\bquarter (?:past|after) (\d{1,2})\b/g, "$1:15")
    .replace(/\bquarter (?:to|till|of) (\d{1,2})\b/g, (_m, h: string) => `${+h === 1 ? 12 : +h - 1}:45`)
    .replace(/\b(\d{1,2}) ([0-5]\d)\b/g, "$1:$2")
    .replace(/\b(\d{1,2})([0-5][05])\b(?!:)/g, "$1:$2")
    .replace(/\bnoon\b/g, "12 pm")
    .replace(/\bmidnight\b/g, "12 am");
}

/** The day or time in a yes to `ev`. Null = the line names none. (pure) */
export function newTime(text: string, ev: CalEvent, now: number): NewTime | null {
  let s = digits(text);
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
  const old = new Date(allDay ? `${ev.start}T12:00` : ev.start);
  const today = new Date(now);
  const day = (add: number, from = today) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + add);
  /** Takes what matches out of the line, so that what is left over is seen. */
  const take = <T,>(re: RegExp, read: (m: RegExpExecArray) => T): T[] => {
    const out: T[] = [];
    s = s.replace(re, (...a) => (out.push(read(a as unknown as RegExpExecArray)), " # "));
    return out;
  };

  // ---- which day ----
  let noSuchDay = false; // "the 32nd"
  const byDate = (month: number | null, date: number) => {
    const d = new Date(today.getFullYear(), month ?? today.getMonth(), date);
    if (d < day(0)) month === null ? d.setMonth(d.getMonth() + 1) : d.setFullYear(d.getFullYear() + 1);
    if (d.getDate() !== date || (month ?? 0) > 11) noSuchDay = true;
    return d;
  };
  const days = [
    ...take(/\b(?:the )?day after tomorrow\b/g, () => day(2)),
    ...take(new RegExp(String.raw`\b(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")}) (?:the )?(\d{1,2})(?:st|nd|rd|th)?\b(?!:)(?: 20\d\d\b)?`, "g"), (m) => byDate(MONTHS.findIndex((x) => x.startsWith(m[1].slice(0, 3))), +m[2])),
    ...take(/\b(\d{1,2})\/(\d{1,2})\b/g, (m) => byDate(+m[1] - 1, +m[2])),
    ...take(/\b(\d{1,2})(?:st|nd|rd|th)\b/g, (m) => byDate(null, +m[1])),
    // (before 4 am "tomorrow" is the day that is about to start, as when he made the event)
    ...take(/\btomorrow\b/g, () => day(today.getHours() < 4 ? 0 : 1)),
    ...take(/\btoday\b/g, () => day(0)),
  ];
  const tonight = take(/\b(?:tonight|this (?=morning|afternoon|evening))\b/g, () => day(0));
  if (/\btonight\b/.test(digits(text))) s += " night ";
  days.push(...tonight);
  const named = take(new RegExp(String.raw`\b(next )?(${DAYS.join("|")})s?\b`, "g"), (m) => ({ w: DAYS.indexOf(m[2]), next: !!m[1] }));
  let soonest = false; // a bare weekday that is today: next week once its time is past
  for (const { w, next } of named) {
    if (days.some((d) => d.getDay() === w)) continue;
    // ("next Saturday" for this Saturday's event is the one after it; for one a week or more away it is that one)
    if (old.getDay() === w && !days.length) days.push(day(next && old < day(7) ? 7 : 0, old));
    else if (next) days.push(day(7 - ((today.getDay() + 6) % 7) + ((w + 6) % 7)));
    else {
      soonest = w === today.getDay();
      days.push(day((w - today.getDay() + 7) % 7));
    }
  }

  // ---- what time ----
  const times = take(/\b(\d{1,2})(?::(\d\d))?(?: ([ap]m))?\b(?![:/])/g, (m) => ({ h: +m[1], m: +(m[2] ?? 0), ap: m[3] ?? "" }));
  const part = /\bmorning\b/.test(s) ? "am" : /\b(?:afternoon|evening|night)\b/.test(s) ? "pm" : "";
  const shift = /\b(?:earlier|sooner|later|hours?|minutes?|mins?|before|after|until|till|between|quarter|half|past)\b|#\s+(?:oh|fifteen|twenty|thirty|forty|fifty)\b/.test(s); // ("noon thirty")
  const vague = /\b(?:another|different|other|new|change|switch|move|wrong|better)\b.*\b(?:time|day|date|hour)\b|\b(?:next|this) (?:week|month)\b|\bweekend\b|\bsometime\b|\b(?:half|quarter) (?:past|after|to|till)\b|\b(?:earlier|sooner)\b|\b(?:hours?|minutes?|mins?|days?|weeks?) later\b|\bin (?:an?|half an|\d+|#|a few|a couple(?: of)?) (?:hours?|minutes?|mins?|days?|weeks?)\b/.test(s);
  if (!days.length && !times.length && !part && !vague && !/\d/.test(s)) return null;
  if (noSuchDay || new Set(days.map((d) => d.getTime())).size > 1) return ASK_DAY;
  if (vague && !times.length) return /\b(?:day|date|days|weeks?|weekend|month)\b/.test(s) ? ASK_DAY : ASK_TIME;
  const one = times[0];
  if (/\d/.test(s) || shift || times.some((t) => t.h !== one.h || t.m !== one.m || t.ap !== one.ap) || isNaN(old.getTime())) return ASK_TIME;
  if (one && (one.h > 23 || one.m > 59 || (one.ap && (one.h > 12 || !one.h || (part && part !== one.ap && !(one.h === 12 && part === "pm")))))) return ASK_TIME;

  const on = days[0] ?? day(0, old);
  const at = (h: number, m: number, d = on) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);
  let start: Date;
  if (one) {
    const ap = one.ap || part;
    let hour = one.h;
    if (ap && hour <= 12) {
      if (hour === 12 && !one.ap) return ASK_TIME; // ("12 tonight")
      // (midnight ends the day it is said of; with no day named, the proposed midnight said again is that one)
      const again = !allDay && !old.getHours() && !days.length;
      hour = (hour % 12) + (ap === "pm" ? 12 : one.h === 12 && !again ? 24 : 0);
    } else if (hour >= 1 && hour <= 12) {
      // no am or pm: the same half of the day as the proposed time when it is that hour, else the nearest one that is
      // still ahead and not in the small hours. He says which it is when he asks.
      const was = allDay ? 15 : old.getHours();
      const both = [hour % 12, (hour % 12) + 12];
      const ahead = both.filter((h) => at(h, one.m).getTime() > now || soonest);
      const awake = (ahead.length ? ahead : both).filter((h) => h >= 7 || was < 7);
      hour = !allDay && was % 12 === hour % 12 ? was : (awake.length ? awake : both).sort((a, b) => Math.abs(a - was) - Math.abs(b - was))[0];
    }
    start = at(hour, one.m);
  } else {
    const h = old.getHours();
    if (part && (allDay || part !== (h < 12 ? "am" : "pm") || (/\bafternoon\b/.test(s) ? h >= 18 : part === "pm" && h < 17))) return ASK_TIME;
    // (another day for an event at midnight: the night after that day too)
    const night = !h && !old.getMinutes() && on.toDateString() !== old.toDateString();
    start = allDay ? on : at(night ? 24 : h, old.getMinutes());
  }
  const timed = !!one || !allDay;
  if (soonest && timed && start.getTime() <= now) start.setDate(start.getDate() + 7);
  if (timed && !allDay ? start.getTime() === old.getTime() : !timed && start.getTime() === day(0, old).getTime()) return { kind: "same" };
  if (timed && start.getTime() <= now) return ASK_TIME; // (that time is over)

  const two = (n: number) => String(n).padStart(2, "0");
  const dateOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const iso = (d: Date) => (timed ? `${dateOf(d)}T${two(d.getHours())}:${two(d.getMinutes())}:00` : dateOf(d));
  // (the same length; an all-day event given a time gets the usual hour)
  const long = ev.end ? new Date(allDay ? `${ev.end}T12:00` : ev.end).getTime() - old.getTime() : NaN;
  const end = isNaN(long) || (allDay && timed) ? undefined : iso(timed ? new Date(start.getTime() + long) : day(Math.round(long / 86400e3), start));
  const words = dueText(timed ? start.getTime() : at(12, 0, start).getTime(), now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  // (midnight belongs to two days: he says the night. "Friday night at midnight", "Friday night, Jan 15, at midnight")
  const eve = day(-1, start);
  const far = eve.getTime() >= day(7).getTime() ? `, ${eve.toLocaleDateString("en-US", { month: "short", day: "numeric" })},` : "";
  const said = timed && !/^to(?:night|morrow)/.test(words) && / at midnight$/.test(words) ? `${eve.toLocaleDateString("en-US", { weekday: "long" })} night${far} at midnight` : timed ? words.replace(":00 ", " ").replace("12 PM", "noon").replace(/^today(?= at (?:[5-9]|1[01])(?::\d\d)? PM)/, "tonight") : words.replace(/ at .*$/, "");
  return { kind: "new", ev: { ...ev, start: iso(start), end }, line: `${said[0].toUpperCase()}${said.slice(1)} instead?` };
}
