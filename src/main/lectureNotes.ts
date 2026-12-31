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
export function notesText(n: LectureNotes, meta: { course: string; date: string; length: string; note?: string }, transcript: string): string {
  const out: string[] = [];
  out.push(`${meta.course ? `${meta.course} · ` : ""}${meta.date} · ${meta.length}`);
  if (meta.note) out.push(meta.note);
  if (n.summary) out.push("", "SUMMARY", n.summary);
  if (n.exam_alerts.length) out.push("", "⚠️ THE PROFESSOR FLAGGED (likely on the exam)", ...n.exam_alerts.map((x) => `• ${x}`));
  for (const s of n.sections) out.push("", s.heading.toUpperCase(), ...s.points.map((p) => `• ${p}`));
  if (n.key_terms.length) out.push("", "KEY TERMS", ...n.key_terms.map((k) => `• ${k.term}: ${k.definition}`));
  if (n.questions.length) out.push("", "QUESTIONS TO REVIEW", ...n.questions.map((q) => `• ${q}`));
  if (transcript.trim()) out.push("", "FULL TRANSCRIPT", transcript.trim());
  return out.join("\n");
}

// ---- are the small model's notes good enough? (checked against the transcript, no AI) ----
type Draft = Partial<LectureNotes>;
const list = <T>(x: T[] | undefined): T[] => (Array.isArray(x) ? x : []);
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[a-z][a-z'-]*/g) ?? [];
const COMMON = new Set(
  "about above actually after again also always another anything around because before being below between called could course different doing down during each enough every everything example first from going gonna have having here itself just kind know last later let's like little look make many maybe mean might more most much need never next number often only other over people pretty problem question really remember right same second should since some something sometimes still such take talk than that that's their them then there these they thing things think this those three through today together tomorrow under until using very want week well were what when where which while will with without would yeah your you're class lecture professor chapter"
    .split(" ")
);
/** The same word in another form: "mitochondrion", "mitochondria". */
const stem = (w: string) => (w.length > 6 ? w.slice(0, 6) : w.replace(/s$/, ""));
const telling = (s: string) => wordsOf(s).filter((w) => w.length >= 4 && !COMMON.has(w)).map(stem);

/** Enough to be worth keeping: a title, a summary and at least one section that says something. (pure) */
export const usableNotes = (n: Draft): boolean => !!(n.title && n.summary && list(n.sections).some((s) => list(s?.points).length));

const NUMBER: Record<string, number> = {};
"zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ").forEach((w, i) => (NUMBER[w] = i));
"zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth".split(" ").forEach((w, i) => (NUMBER[w] = i));
"twenty thirty forty fifty sixty seventy eighty ninety".split(" ").forEach((w, i) => (NUMBER[w] = NUMBER[w.replace(/y$/, "ieth")] = NUMBER[w.replace(/y$/, "ies")] = (i + 2) * 10));
const SCALE: Record<string, number> = { dozen: 12, hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };

/** What a run of number words can mean: "three hundred five" 305, "twenty twenty five" 2025. */
function spoken(run: string[]): number[] {
  let total = 0, cur = 0;
  const groups: number[] = [];
  for (const w of run) {
    if (w === "hundred" || w === "dozen") cur = (cur || 1) * SCALE[w];
    else if (w in SCALE) (total += (cur || 1) * SCALE[w]), (cur = 0);
    else cur += NUMBER[w];
    if (w in SCALE) continue;
    const last = groups[groups.length - 1];
    if (last !== undefined && last >= 20 && last % 10 === 0 && NUMBER[w] < 10) groups[groups.length - 1] += NUMBER[w];
    else groups.push(NUMBER[w]);
  }
  return groups.length > 1 ? [total + cur, Number(groups.join(""))] : [total + cur];
}
const digits = (s: string): number[] => (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => Number(x.replace(/,/g, "")));
/** Every number the transcript could mean, written or said. Generous on purpose. */
function numbersSaid(t: string): Set<number> {
  const out = new Set(digits(t));
  const w: string[] = t.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];
  const isNum = (x: string | undefined) => x !== undefined && (x in NUMBER || x in SCALE);
  for (let i = 0; i < w.length; i++) {
    if (!isNum(w[i])) continue;
    // every stretch of number words that starts here ("and" may sit inside one)
    for (let j = i, run: string[] = []; j < w.length && run.length < 8 && (isNum(w[j]) || (w[j] === "and" && isNum(w[j + 1]))); j++) {
      if (w[j] === "and") continue;
      run.push(w[j]);
      if (w[j].endsWith("ies")) out.add(1900 + NUMBER[w[j]]); // "the nineties"
      for (const v of spoken(run)) {
        out.add(v);
        if (w[j + 1] === "point") {
          let d = "", k = j + 2;
          while (w[k] !== undefined && (/^\d+$/.test(w[k]) || NUMBER[w[k]] < 100)) d += /^\d+$/.test(w[k]) ? w[k++] : String(NUMBER[w[k++]]);
          if (d) out.add(Number(`${v}.${d}`));
        }
        if (w[j + 1] === "and" && w[j + 3] === "half") out.add(v + 0.5);
      }
    }
  }
  for (let i = 0; i < w.length; i++) if (w[i] === "point" && NUMBER[w[i + 1]] < 10) out.add(Number(`0.${NUMBER[w[i + 1]]}${NUMBER[w[i + 2]] < 10 ? NUMBER[w[i + 2]] : ""}`));
  return out;
}

/** What a professor says when it matters. "test" only as the thing they sit, never "we test whether". */
const FLAG = /\b(?:exams?|midterms?|finals? exam|quiz(?:zes)?|on the final(?! (?:step|stage|slide|page|part|day|note|chapter))|(?:will|going to|gonna|'ll|might) ask you about|star (?:that|this)|need to know|know this cold|will be tested|(?:the|a|this|that|next|your|our|\w+day'?s|first|second|unit|practice) tests?(?! statistic)|tests? (?:is\b|(?:on |next )?\w+day\b|next week|tomorrow)|due(?! to\b)|read (?:the )?chapters?)\b/i;
/** Words of the flag itself: they say nothing about what it is about. */
const FLAG_WORDS = new Set(["final", "tested", "cold"]);

/** "4 chambers", "four chambers": the small numbers next to each thing. */
function counted(t: string): Map<string, Set<number>> {
  const w: string[] = t.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) ?? [];
  const out = new Map<string, Set<number>>();
  for (let i = 0; i + 1 < w.length; i++) {
    const v = /^\d+$/.test(w[i]) ? Number(w[i]) : /(?:th|st|nd|rd|ies)$/.test(w[i]) ? NaN : (NUMBER[w[i]] ?? NaN);
    const thing = w[i + 1];
    if (!(v >= 2 && v <= 10) || thing.length < 3 || /\d/.test(thing) || COMMON.has(thing) || thing in NUMBER || thing in SCALE) continue;
    const key = stem(thing);
    out.set(key, (out.get(key) ?? new Set()).add(v));
  }
  return out;
}

/** What is thin or wrong about these notes. Empty: they will do. (pure) */
export function notesMiss(n: Draft, transcript: string): string[] {
  const miss: string[] = [];
  const sections = list(n.sections), cards = list(n.flashcards), alerts = list(n.exam_alerts);
  const all = [n.title, n.summary, ...sections.flatMap((s) => [s?.heading, ...list(s?.points)]), ...list(n.key_terms).flatMap((k) => [k?.term, k?.definition]), ...alerts, ...cards.flatMap((c) => [c?.q, c?.a]), ...list(n.questions)].join("\n");
  const whole = usableNotes(n) && [n.sections, n.key_terms, n.exam_alerts, n.flashcards, n.questions].every(Array.isArray) && sections.every((s) => s?.heading && list(s.points).length) && cards.every((c) => c?.q && c?.a);
  if (!whole) miss.push("incomplete");

  const said = wordsOf(transcript);
  const words = transcript.split(/\s+/).filter(Boolean).length;
  const needSections = words < 600 ? 1 : Math.max(2, Math.floor(words / 1500));
  const needPoints = Math.min(Math.max(8, Math.floor(words / 200)), Math.max(2, Math.floor(words / 60)));
  const needCards = Math.min(8, Math.max(2, Math.floor(words / 100)));
  if (sections.length < needSections || sections.reduce((k, s) => k + list(s?.points).length, 0) < needPoints || cards.length < needCards) miss.push("thin");

  // the whole class is in there, not only its start
  if (said.length >= 300) {
    const parts = Array.from({ length: 10 }, (_, i) => new Set(said.slice(Math.floor((i * said.length) / 10), Math.floor(((i + 1) * said.length) / 10)).filter((w) => w.length >= 5 && !COMMON.has(w)).map(stem)));
    const inParts = new Map<string, number>();
    for (const p of parts) for (const w of p) inParts.set(w, (inParts.get(w) ?? 0) + 1);
    const noted = new Set(telling(all));
    const covered = parts.filter((p) => {
      let own = [...p].filter((w) => inParts.get(w)! <= 3);
      if (!own.length) own = [...p]; // (a class that says the same things all the way through)
      return own.filter((w) => noted.has(w)).length >= Math.min(2, own.length);
    }).length;
    if (covered < 8) miss.push("coverage");
  }

  // what the professor flagged is flagged
  const flagged = alerts.map((a) => new Set(telling(String(a))));
  const sentences = transcript.split(/(?<=[.!?])\s+|\n+/);
  if (sentences.some((s, i) => {
    if (!FLAG.test(s)) return false;
    const about = (x: string) => telling(x).filter((w) => !FLAG_WORDS.has(w));
    const own = [...new Set(about(s))];
    // "you need to know this": what "this" is was said just before
    const key = own.length >= 2 ? own : [...new Set([...own, ...about(sentences[i - 1] ?? "")])];
    const need = own.length >= 2 ? 2 : 1;
    return key.length > 0 && !flagged.some((a) => key.filter((w) => a.has(w)).length >= need);
  })) miss.push("alerts");

  // no number that was never said (10 and under are list and step numbers, unless the class counted the same thing otherwise)
  const heard = numbersSaid(transcript);
  const counts = counted(transcript);
  const otherCount = [...counted(all)].some(([thing, said]) => counts.has(thing) && [...said].some((v) => !counts.get(thing)!.has(v)));
  if (otherCount || digits(all).some((v) => !(Number.isInteger(v) && v <= 10) && !heard.has(v) && !heard.has(Math.round(v * 100 * 1e6) / 1e6) && !heard.has(v / 100))) miss.push("numbers");
  return miss;
}
