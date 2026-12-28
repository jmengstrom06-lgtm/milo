// Never dead air (Dec 4 2026: up to 30 s of silence after "look at problem 37"). If a request runs past 1.5 s with
// nothing said or shown, Milo shows and says ONE short line matched to what he is doing ("Reading problem 37",
// "Checking D2L"). Once per request, never repeated, and nothing at all when the answer lands first. Pure: the
// clock is passed in (tests/progressLine.test.ts).

export const PROGRESS_MS = 1500;

/** What he says while a request of this kind is working. kind = the route (or the local guess). (pure) */
export function progressText(kind: string, o: { problem?: string; app?: string; text?: string } = {}): string {
  const t = String(o.text ?? "").toLowerCase();
  const num = o.problem || t.match(/\b(?:problem|question|number|exercise|#|q)\s*#?\s*(\d{1,3}[a-z]?)\b/)?.[1] || "";
  switch (kind) {
    case "look":
    case "goto":
    case "mode":
    case "handle":
    case "sweep":
    case "checkwork":
    case "screen_question":
      return num ? `Reading problem ${num}` : kind === "screen_question" ? "Reading your screen" : "Reading the problem";
    case "classes":
    case "brief":
    case "radar":
    case "d2lclass":
    case "discussion":
      return "Checking D2L";
    case "kit":
    case "in_app":
      return o.app === "sheet" ? "Making your sheet" : o.app === "sketch" ? "Drawing it" : o.app === "notes" || /\b(guide|notes)\b/.test(t) ? "Writing your guide" : "Getting it ready";
    case "reading":
      return "Reading it now";
    case "quiz":
      return "Making your quiz";
    case "edit_paper":
    case "cite":
      return "Reading your paper";
    case "paper":
      return "Starting your paper";
    case "research":
      return "Looking it up";
    case "aevos":
    case "home":
      return "Opening Aevos";
    case "task":
    case "chain":
      return "On it";
    case "build":
      return "Building it";
    default:
      return "Thinking it over";
  }
}

export type ProgressDeps = {
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (t: unknown) => void;
  /** show and say the line (once) */
  show: (line: string) => void;
  /** true = not now (a wake is being checked on this Mac, or the student is mid-line): the line is skipped */
  hold?: () => boolean;
  /** the line that is showing is over: something real was said or shown */
  over?: () => void;
  /** the line was skipped because of hold() (a label for the log) */
  skipped?: (line: string) => void;
};

/** May Milo start a line nobody asked for right now (a progress line, "That's problem 37", a heads-up)? Never
 *  while a wake waits for whisper on this Mac (speaking mutes the mic, which refuses that wake and deletes the
 *  student's held words: "Milo, stop" would be lost), never while the go-ahead window waits for the request, and
 *  never while the student is mid-line. (pure) */
export function mayInterject(s: { wakePending?: boolean; midLine?: boolean; goAhead?: boolean }): boolean {
  return !s.wakePending && !s.midLine && !s.goAhead;
}

/** One request's watch: start() when work begins, answered() the moment anything is said or shown. */
export class ProgressWatch {
  private timer: unknown = null;
  private run = 0;
  /** how many requests began: a number while this one has had no answer, else null */
  private asked = 0;
  /** the line that went out for the current request, or "" */
  said = "";
  constructor(private d: ProgressDeps, private ms = PROGRESS_MS) {}
  /** Work began on a request. line() is asked at fire time (the route may be known by then). */
  start(line: () => string) {
    this.stop();
    this.asked++;
    const run = ++this.run;
    this.said = "";
    this.timer = this.d.setTimer(() => {
      this.timer = null;
      if (run !== this.run) return;
      const l = line();
      if (!l) return;
      this.run++; // once per request (said or skipped)
      if (this.d.hold?.()) {
        this.d.skipped?.(l);
        return;
      }
      this.said = l;
      this.d.show(l);
    }, this.ms);
  }
  /** Something was said or shown for this request: no line now. */
  answered() {
    this.stop();
    if (this.said) this.d.over?.();
    this.said = "";
  }
  stop() {
    this.run++;
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
  }
  get unanswered(): number | null {
    return this.waiting || this.said ? this.asked : null;
  }
  get waiting() {
    return this.timer !== null;
  }
}

// ---- speaking sooner, and short ------------------------------------------------------------------------------

/** About 15 s of speech. */
export const SPOKEN_MAX_WORDS = 45;
export const SPOKEN_MAX_SENTENCES = 3;

const flat = (text: string) =>
  String(text ?? "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const sentencesOf = (text: string) => (flat(text).match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? []).map((s) => s.trim()).filter(Boolean);
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** What he says out loud of an answer: its first 2 or 3 sentences, about 15 s at most. The whole answer stays on
 *  screen. Short answers are said whole. (pure) */
export function spokenPart(text: string): { say: string; cut: boolean } {
  const all = sentencesOf(text);
  if (!all.length) return { say: flat(text), cut: false };
  const out: string[] = [];
  let n = 0;
  for (const s of all) {
    const w = words(s);
    if (out.length && (out.length >= SPOKEN_MAX_SENTENCES || n + w > SPOKEN_MAX_WORDS)) break;
    out.push(s);
    n += w;
  }
  let say = out.join(" ");
  if (out.length === 1 && n > SPOKEN_MAX_WORDS + 15) {
    // one very long sentence: up to a natural pause near the limit
    const ws = say.split(/\s+/);
    const head = ws.slice(0, SPOKEN_MAX_WORDS).join(" ");
    const cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "));
    say = (cut > 40 ? head.slice(0, cut) : head).replace(/[,;:]$/, "") + ".";
  }
  return { say, cut: out.length < all.length || say.length < flat(text).length - 2 };
}

/** The first complete sentence of a text that is still arriving, or null if none is complete yet. A sentence
 *  ends at . ! or ? followed by a space; a 1-word "Yes." joins the next one (and "Dr. Lee" is never cut). (pure) */
export function firstSentence(sofar: string, finished = false): string | null {
  const t = flat(sofar);
  const re = /[.!?]+["')\]]*(?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const head = t.slice(0, m.index + m[0].length).trim();
    if (head.split(/\s+/).length >= 2 && !/\b(?:dr|mr|mrs|ms|prof|vs|etc|e\.g|i\.e|st|no)\.$/i.test(head)) return head;
  }
  return finished && t ? t : null;
}
