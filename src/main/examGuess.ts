// The student's own words about what is on an exam, and the guess Milo puts in the box when a professor's line is not
// plain. A guess is never a fact: it only counts once the student says so, and then it is read like any words typed there.
import { unitsLabel } from "./classGuide";
import { best, CAUTION, COURSE, plainTopic, readPart, unitsAt, unitsIn, WORD, type Part, type Topic, type Units } from "./examCovers";
import { mentions, splitTopics, squash, up } from "./examText";
import { topicKey } from "./topicKey";

export type Words = { topics: Topic[]; units: Units | null; label: string };
const EXCEPT = /[\s,;(]*\b(?:except(?:\s+for)?|excluding|but not|not|without|minus|skip)\b\s*/i;
/** How the student begins: "it covers", "just". */
const LEAD = /^\W*(?:(?:i think|it['’]?s|it is|it|just|only|on|covers?|covering|topics?|are|is)\b[\s:]*)+/i;
/** Words that name nothing by themselves: "the notes", "lecture material". */
const EMPTY = (name: string) => !name.split(/\s+/).some((w) => /\p{L}{2}/u.test(w) && !COURSE.test(w) && !/^(?:of|and|the|for|in|to|with|a|an|on|by|only|just|all|everything|no|any)$/i.test(w));

/** What the student typed: chapters, topics, or both. One odd item doesn't spoil the rest. (pure) */
export function readWords(text: string): Words {
  const typed = squash(text.replace(/\n/g, "; "));
  const s = typed.slice(LEAD.exec(typed)?.[0].length ?? 0).split(/\b(?:only|just)\s+/i).join("").replace(/[\s.]+$/, "");
  const p = readPart(` covers ${s}`, false);
  if (p?.topics.length) return { topics: p.topics, units: p.units[0] ?? null, label: p.label };
  const cut = EXCEPT.exec(s);
  const kept = cut ? s.slice(0, cut.index) : s;
  const topics: Topic[] = [];
  const units: Units[] = [];
  const list = (x: string) => topics.push(...splitTopics(x.replace(/^[\s,;:.]*(?:(?:and|plus|&)\s+)?|[\s,;]*(?:\b(?:and|plus)\s*)?$/gi, "")).filter((t) => !EMPTY(t.name)).map((t) => ({ ...t, units: [] })));
  const starts = new RegExp(String.raw`\b${WORD}\s*\d`, "gi");
  let at = 0;
  for (let m = starts.exec(kept); m; m = starts.exec(kept)) {
    if (m.index < at) continue;
    const u = unitsAt(kept, m.index);
    if (!u) continue;
    list(kept.slice(at, m.index));
    topics.push(...u.topics), units.push(...u.units);
    starts.lastIndex = at = u.end;
  }
  list(kept.slice(at));
  const all = best(units);
  const word = all?.word ?? "chapter";
  const out = cut ? s.slice(cut.index + cut[0].length) : "";
  const off = unitsIn(/^\d/.test(out) ? `${word} ${out}` : out).flatMap((u) => u.units);
  const names = splitTopics(out).map((t) => topicKey(t.name));
  const left = topics.filter((t) => !(t.units.length && t.units.every((n) => off.includes(n))) && !names.includes(topicKey(t.name) || "-"));
  return { topics: left, units: all && { word, units: all.units.filter((n) => !off.includes(n)) }, label: "" };
}

/** The most the box takes. */
const MOST = 300;
/** Topics as the student would write them: "Chapters 5 to 8", "Bonds, Stocks, Options". "" when it doesn't fit, or would not
 *  be read back as the same. (pure) */
export function written(w: Words): string {
  const u = w.units;
  const bare = !!u && w.topics.every((t) => !t.name);
  const one = (t: Topic) => `${t.units.length && u ? `${up(u.word)} ${t.units[0]}: ` : ""}${t.name}${t.detail ? ` (${t.detail})` : ""}`;
  const text = w.label && w.topics.every((t) => t.units.length) ? w.label : bare ? up(unitsLabel(u.word, u.units)) : w.topics.map(one).join(w.topics.some((t) => /[,:]|\band\b/i.test(one(t))) || w.topics.length < 3 ? "; " : ", ");
  const same = (x: Words) => JSON.stringify([x.units?.units ?? [], x.topics.map((t) => topicKey(t.name)).sort()]);
  return w.topics.length && text.length <= MOST && same(readWords(text)) === same(w) ? text : "";
}

/** Where a line stops saying what is on it, and says something about it. */
const TURN = /\s*[,;:(]?\s*\b(?:(?:and|but|with|which|so|because|if|plus)\s+)*(?:except\w*|exclud\w*|not|no|never|if|unless|emphas\w*|focus\w*|weight\w*|but|however|less|more|mostly|ignor\w*|skip\w*|know|bring|will|is|are|which|possibly|maybe|tentative\w*|or whatever|may be|might)\b.*$|[.!?]\s.*$/i;
const COVERS = /\b(?:cover(?:s|ed|ing|age)?|includes?|topics?(?:\s+(?:are|include))?|asks? about|tests?|material|focus(?:es)? on|responsible for|builds? on|is on|are on|over)\b(?:\s+(?:is|are|include|only|just|mostly|mainly|the following|both|each|roughly))*\s*:?\s*/i;
/** What a professor's line most likely means, as it would be typed in the box. "" when there is no good guess. (pure) */
export function guess(line: string, key: string): string {
  const ms = mentions(line);
  const k = ms.findIndex((m) => m.key === key);
  const after = k < 0 ? line : line.slice(ms[k].end, ms[k + 1]?.start ?? line.length);
  const number = new RegExp(String.raw`\b${WORD}\s*\d`, "i");
  // "Chapters 1-6 are on the midterm"
  const part = k >= 0 && !number.test(after) && number.test(line.slice(ms[k - 1]?.end ?? 0, ms[k].start)) ? line.slice(ms[k - 1]?.end ?? 0, ms[k].start) : after;
  // (what a final has beside all of the course is no guess for the whole of it)
  if (/\b(?:cumulative|comprehensive|everything)\b|\)\s*(?:to|through|-|–)\s*\d/i.test(part)) return "";
  // ("two of the following", "no longer covers", "does it cover ...?")
  if (/\b(?:one|two|three|some) of\b|\?/i.test(part) || /\b(?:not|no longer|never|\w+n['’]t)\b[^,;.]{0,25}$/i.test(part.slice(0, part.search(/\bcovers?\b|\d/i) + 1))) return "";
  const verb = COVERS.exec(part);
  const tail = verb ? part.slice(verb.index + verb[0].length) : part.replace(/^[^:]*:\s*(?=\p{L}[^:]*$)/u, "");
  const from = number.exec(part)?.index;
  const say = (p: Part | null) => (p?.topics.length ? written({ topics: p.topics, units: p.units[0] ?? null, label: p.label }) : "");
  for (const t of [tail, ...(from === undefined ? [] : [part.slice(from)])]) {
    const got = say(readPart(` covers ${t}`, false)) || say(readPart(` covers ${t.replace(TURN, "")}`, false));
    if (got) return got;
  }
  const first = from === undefined ? null : unitsAt(part, from);
  if (first && !number.test(part.slice(first.end))) return written({ topics: first.topics, units: first.units[0], label: first.label });
  const u = best(unitsIn(part.replace(TURN, "")).filter((x) => x.word !== "week" || x.units.length > 1));
  if (u) return written({ topics: u.units.map((n) => ({ name: "", detail: "", units: [n] })), units: u, label: "" });
  if (!verb && k >= 0 && !/^\s*[:–-]/.test(after)) return "";
  const items = splitTopics(tail.replace(TURN, ""));
  const good = items.filter((t) => plainTopic(t.name, t.detail));
  // ("integration by parts" is no more than a word Milo is unsure of; "whatever I decide" is no topic)
  const kept = items.filter((t) => good.includes(t) || (!EMPTY(t.name) && !CAUTION.test(t.name) && !/\b(?:you|your|my|we|our|i|what\w*|this|that|\d+)\b|\bor\b/i.test(t.name)));
  return good.length > 1 && good.length * 3 >= items.length * 2 && good.every((t) => kept.includes(t)) && items.length - kept.length <= 1 ? written({ topics: kept.map((t) => ({ ...t, units: [] })), units: null, label: "" }) : "";
}

const OFF = /\b(?:pull\w*|leav\w*|drop\w*|skip\w*|remov\w*|omit\w*|forget|ignore|not|no|out|moves? to|moved to|\w+n['’]t)\b/i;
const ON = /\b(?:add\w*|also|too|fair game|as well|plus)\b/i;
/** What was read, after a line that may change it: "I'm pulling chapter 7". "" when that line names chapters and doesn't say
 *  what to do with them. (pure) */
export function changed(w: Words, line: string): string {
  // ("Section 7.4 is out" leaves chapter 7 on it)
  const named = /\d\.\d/.test(line) ? [] : best(unitsIn(line))?.units ?? [];
  const off = OFF.test(line);
  if (w.units && named.length) {
    const mine = w.units.units;
    if (named.every((n) => mine.includes(n))) {
      if (!off) return /\bcount\w*|\bemphas\w*|\blight\w*|\bmost\w*/i.test(line) ? written(w) : "";
    } else if (off || !ON.test(line)) return "";
    const units = off ? mine.filter((n) => !named.includes(n)) : [...new Set([...mine, ...named])].sort((a, b) => a - b);
    const added = units.filter((n) => !mine.includes(n)).map((n) => ({ name: "", detail: "", units: [n] }));
    return written({ topics: [...w.topics.filter((t) => t.units.every((n) => units.includes(n))), ...added], units: { ...w.units, units }, label: "" });
  }
  const said = ` ${topicKey(line)} `;
  return written(off ? { ...w, topics: w.topics.filter((t) => !t.name || !said.includes(` ${topicKey(t.name)} `)) } : w);
}
