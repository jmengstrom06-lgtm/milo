// Pure (unit-tested): lecture voice commands, and turning the AI's notes into the Notes app's text.

export type LectureNotes = {
  title: string;
  summary: string;
  sections: { heading: string; points: string[] }[];
  key_terms: { term: string; definition: string }[];
  exam_alerts: string[];
  flashcards: { q: string; a: string }[];
  questions: string[];
};

/** Asked of Milo ("can you", "I need you to"), never what the student does themselves ("I need to listen to my lecture"). */
const POLITE = /^(?:(?:hey|ok|okay|so|um+|uh+|milo|please|just|now)[ ,]+|(?:can|could|will|would) you (?:please )?|(?:i|we) (?:need|want|would like) you to |i'?d like you to |i'?m gonna need you to |let'?s |go ahead and )+/;
const HEAR = /^(?:(?:start )?(?:listening|listen) to|(?:start )?record(?:ing)?|(?:start )?tak(?:e|ing) notes (?:on|for|during|in)|sit in on) (?:(?:my|the|this|our|a) )?(?:today'?s )?((?:[\w'&.-]+ ){0,7}?)(?:lecture|class|lesson|professor|prof)(?: (?:for me|now|right now|today|please))*$/;
/** Words that make it something else: a file, a recording, a table, another day. */
const NOT_LIVE = /\b(?:for|this|chapters?|grades?|movies?|films?|notes?|schedule|attendance|homework|assignments?|quiz|exam|in|on|at|from|about|with|then|that|slides?|pdf|readings?|recordings?|videos?|presentation|music|songs?|last|yesterday'?s?|old|missed)\b/;
/** "listen to my stats lecture", "I need you to record class", "start the lecture listener" -> start. "class is over" -> stop.
 *  It turns the mic on, so the whole line has to be this and nothing else; anything looser goes to the AI router. (pure) */
export function lectureCommand(raw: string): { do: "start"; course: string } | { do: "stop" } | null {
  const from = raw.match(/\s*\(for ([^()]{2,80})\)\s*$/); // (a class page adds its class)
  const said = (from ? raw.slice(0, from.index) : raw).toLowerCase().replace(/[’‘]/g, "'").replace(/[.!?]+$/, "").trim();
  if (/^(stop|end|finish|pause)( (listening|recording|the recording|taking notes|lecture mode))( (to|for|on) (the |this |my )?(lecture|class))?$|^(class|lecture)( is|'s)? (over|done|finished)$|^(the )?(class|lecture) (just )?ended$|^(we'?re|i'?m) (out of class|done with class)$/.test(said))
    return { do: "stop" };
  const start = (course = "") => ({ do: "start" as const, course: course.trim() || (from ? from[1].trim().toLowerCase() : "") });
  const t = said.replace(POLITE, "");
  const tool = t.match(/^(?:start|open|use|turn on|launch|run|begin)(?: up)? (?:the |your |my )?(?:lecture|class) (?:listener|recorder|mode)(?: (?:for|in) (?:my |the )?(.{2,60}?))?(?: (?:class|lecture))?$|^lecture mode(?: for (?:my |the )?(.{2,60}?))?(?: (?:class|lecture))?$/);
  if (tool) return start(tool[1] ?? tool[2]);
  const m = t.match(HEAR);
  return m && !NOT_LIVE.test(m[1]) ? start(m[1]) : null;
}

/** Past lectures at the same weekday and time (within 40 min) say which class this is. Most common wins. (pure) */
export function scheduleMatch(past: { classId: string | null; startedAt: number }[], now: number): string | null {
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  const votes = new Map<string, number>();
  for (const p of past) {
    if (!p.classId) continue;
    const q = new Date(p.startedAt);
    if (q.getDay() !== d.getDay() || now - p.startedAt < 3600e3) continue;
    if (Math.abs(q.getHours() * 60 + q.getMinutes() - mins) > 40) continue;
    votes.set(p.classId, (votes.get(p.classId) ?? 0) + 1);
  }
  return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** Minutes as "52 min" / "1 hr 15 min". */
export const minutesText = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
};

/** The note's text, as the Notes app shows it (plain text with simple markers). */
export function notesText(n: LectureNotes, meta: { course: string; date: string; length: string }, transcript: string): string {
  const out: string[] = [];
  out.push(`${meta.course ? `${meta.course} · ` : ""}${meta.date} · ${meta.length}`);
  if (n.summary) out.push("", "SUMMARY", n.summary);
  if (n.exam_alerts.length) out.push("", "⚠️ THE PROFESSOR FLAGGED (likely on the exam)", ...n.exam_alerts.map((x) => `• ${x}`));
  for (const s of n.sections) out.push("", s.heading.toUpperCase(), ...s.points.map((p) => `• ${p}`));
  if (n.key_terms.length) out.push("", "KEY TERMS", ...n.key_terms.map((k) => `• ${k.term}: ${k.definition}`));
  if (n.questions.length) out.push("", "QUESTIONS TO REVIEW", ...n.questions.map((q) => `• ${q}`));
  if (transcript.trim()) out.push("", "FULL TRANSCRIPT", transcript.trim());
  return out.join("\n");
}
