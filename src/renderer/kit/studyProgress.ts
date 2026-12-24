// Where the student left a study set, so opening it again picks up there. Pure: kept inside the set's own library
// item (data.progress), which already saves and syncs.

export type StudyResult = { correct: boolean; answer: string; feedback: string } | null;
export type StudyProgress = {
  /** the question the student is on */
  i: number;
  /** lesson points already shown (learn mode); -1 when the lesson is over or there is none */
  lesson: number;
  results: StudyResult[];
  /** test seconds left, else null */
  left: number | null;
  finished: boolean;
  at: number;
  /** how many questions there were when it was finished (a set can get more after that) */
  of?: number;
};

const TEXT_MAX = 2000;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

function cleanResult(raw: unknown): StudyResult {
  const r = raw as { correct?: unknown; answer?: unknown; feedback?: unknown } | null;
  if (!r || typeof r !== "object" || typeof r.correct !== "boolean") return null;
  const text = (x: unknown) => (typeof x === "string" ? x.slice(0, TEXT_MAX) : "");
  return { correct: r.correct, answer: text(r.answer), feedback: text(r.feedback) };
}

/** Saved progress made safe to start from: null when there is nothing to pick up. A question that was already
 *  answered is not asked again: the student starts on the next open one. */
export function cleanProgress(raw: unknown, itemCount: number, hasLesson: boolean): StudyProgress | null {
  if (!raw || typeof raw !== "object" || !(itemCount > 0)) return null;
  const p = raw as Partial<Record<keyof StudyProgress, unknown>>;
  const results = Array.from(Array.isArray(p.results) ? p.results.slice(0, itemCount) : [], cleanResult); // (Array.from also fills gaps)
  const answered = results.some(Boolean);
  let i = Math.min(itemCount - 1, Math.max(0, Math.floor(num(p.i) ?? 0)));
  const of = num(p.of);
  // it got more questions after the student was through: on to the first one without an answer
  const grew = p.finished === true && of !== null && of < itemCount && !(results.length === itemCount && results.every(Boolean));
  if (grew) i = Array.from({ length: itemCount }, (_, k) => k).find((k) => !results[k]) ?? of;
  const finished = (p.finished === true && !grew) || (results.length === itemCount && results.every(Boolean));
  // any answer, or a later question, means the lesson was over
  let lesson = -1;
  if (hasLesson && !finished && !answered && i === 0) {
    const heard = Math.floor(num(p.lesson) ?? 0);
    lesson = heard === -1 ? -1 : Math.max(0, heard);
    if (lesson === 0) return null;
  } else if (!finished && !answered && i === 0) return null;

  if (!finished && results[i]) {
    for (let k = i + 1; k < itemCount; k++)
      if (!results[k]) {
        i = k;
        break;
      }
  }
  const left = num(p.left);
  return { i, lesson, results, left: left === null ? null : Math.max(0, left), finished, at: num(p.at) ?? 0, ...(finished && of !== null ? { of } : {}) };
}

/** A set from the library, whole: one that was left while its last questions were still being made has what it has, and says
 *  no more than that. */
export function wholeSet<S extends { say?: string; items: unknown[] }>(raw: S): S {
  const { growing: _was, ...set } = raw as S & { growing?: unknown };
  const n = set.items.length;
  return (typeof set.say === "string" && /More are coming\.$/.test(set.say) ? { ...set, say: n === 1 ? "Here's one." : `Here are ${n}.` } : set) as S;
}

/** The one quiet line above a set that was picked up again. */
export function resumeLine(p: StudyProgress | null, itemCount: number): string | null {
  if (!p || p.finished) return null;
  if (p.i > 0) return `Picking up at ${p.i + 1} of ${itemCount}`;
  return p.lesson >= 1 ? "Picking up your lesson" : null;
}
