// Several problems in the area the student picked: Milo works them in number order, either nonstop or one at
// a time (the student says "next"). Pure, so it's tested.
import { labelNum } from "../main/sweepCore";

export type Box = { x: number; y: number; width: number; height: number };
export type Problem = { label: string; box: Box | null }; // box null = not on screen yet (Milo scrolls to find it)

/** "3", "Q3", "#3", "3a", "Question 3" -> [3, "a"]; letters alone ("b") -> [NaN, "b"]. (pure) */
function key(label: string): [number, string] {
  const t = label.toLowerCase().replace(/^(question|problem|q|#|no\.?)\s*/i, "").trim();
  const m = t.match(/^(\d+)\s*([a-z]?)/);
  if (m) return [Number(m[1]), m[2]];
  const l = t.match(/^\(?([a-z])\)?$/);
  return [NaN, l ? l[1] : ""];
}

/** Every problem in printed order: by number when they're numbered, else top to bottom, left to right. (pure) */
export function inOrder(list: Problem[]): Problem[] {
  const seen = new Set<string>();
  const uniq = list.filter((p) => {
    const k = p.label.trim().toLowerCase() || `${Math.round(p.box?.y ?? 0)}:${Math.round(p.box?.x ?? 0)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const numbered = uniq.filter((p) => !isNaN(key(p.label)[0]));
  const byPlace = (a: Problem, b: Problem) => {
    const ay = a.box?.y ?? 1e9, by = b.box?.y ?? 1e9;
    return Math.abs(ay - by) > 8 ? ay - by : (a.box?.x ?? 0) - (b.box?.x ?? 0);
  };
  if (numbered.length >= Math.ceil(uniq.length / 2)) {
    return [...uniq].sort((a, b) => {
      const [na, la] = key(a.label);
      const [nb, lb] = key(b.label);
      if (isNaN(na) || isNaN(nb)) return isNaN(na) && isNaN(nb) ? byPlace(a, b) : isNaN(na) ? 1 : -1;
      return na - nb || la.localeCompare(lb);
    });
  }
  const lettered = uniq.filter((p) => key(p.label)[1] && isNaN(key(p.label)[0]));
  if (lettered.length === uniq.length) return [...uniq].sort((a, b) => key(a.label)[1].localeCompare(key(b.label)[1]));
  return [...uniq].sort(byPlace);
}

/** "do all of them", "solve every problem in the area", "each question": they want the whole set. (pure) */
export function wantsAll(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(parts?|steps?|pieces?|sections?) of (this|that|the|question|problem|number|#|\d)/.test(t)) return false; // "all parts of question 4" is one problem
  return (
    /\b(all|every|each)\b(?: (?:of )?(?:the|these|those|them))?\s*(?:\w+\s+){0,2}(problems?|questions?|ones?|parts?)\b/.test(t) ||
    /\b(all of (them|these|those|it)|the whole (thing|page|area|set)|them all|everything (in|on) (there|here|it|this|the area))\b/.test(t)
  );
}

/** They named one ("number 4", "question 3", "the last one", "this one"): no need to ask about the rest. (pure) */
export function namedOne(text: string): boolean {
  const t = text.toLowerCase();
  return /\b(number|question|problem)\s+(\d+[a-z]?|[a-z]\b|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)\b|\bq\d+\b|#\s*\d+|\b(the )?(first|second|third|last|next|bottom|top) (one|question|problem)\b|\b(this|that) one\b/.test(t) && !wantsAll(t);
}

/** While working through a set: what they said, if it's about the set. (pure) */
export function queueVoice(text: string): "next" | "stop" | "nonstop" | null {
  const t = text.toLowerCase().replace(/^(milo,?\s*)/, "").replace(/[.!?]+$/, "").trim();
  if (/^(stop|that'?s (enough|it|good)|i'?m good|done|no more|stop here|that'?s all)\b/.test(t)) return "stop";
  if (/\b(do (the rest|all the rest|them all)|keep going without stopping|nonstop|non-stop|don'?t stop|finish (them|the rest|all))\b/.test(t)) return "nonstop";
  if (/^(next|next one|next question|next problem|keep going|continue|go on|go ahead|move on|ok(ay)?|ready|yes|yeah|yep|sure|go)\b/.test(t)) return "next";
  return null;
}

/** Their answer to "All of them nonstop, or one at a time?". (pure) */
export function paceChoice(text: string): "one" | "all" | null {
  const t = text.toLowerCase();
  return /\b(one at a time|one by one|each one|stop after|wait|continue|next|go ahead|start)\b/.test(t) ? "one" : /\b(all|nonstop|non-stop|every|straight through|the whole|them all)\b/.test(t) ? "all" : null;
}


const num = (n: number) => (["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n));
/** How Milo names a problem out loud: "number 3", or its label if it isn't a number. (pure) */
export const spoken = (label: string) => (/^\d+[a-z]?$/i.test(label.trim()) ? `number ${label.trim()}` : label.trim());

export const QUEUE_LINES = {
  ask: (n: number) => `I see ${num(n)} problems here. All of them nonstop, or one at a time?`,
  start: (n: number, nonstop: boolean) => (nonstop ? `All ${num(n)}, in order. Starting with the first.` : `One at a time. Here's the first.`),
  next: (label: string) => `Next, ${spoken(label)}.`,
  pause: (label: string, next: string) => `That's ${spoken(label)}. Say next for ${spoken(next)}.`,
  done: (n: number) => `That's all ${num(n)}. Nice work.`,
};

/** "one by one, stop after each" -> one at a time; "nonstop", "all at once" -> nonstop; else they get asked. (pure) */
export function paceFrom(text: string): "one" | "all" | null {
  const t = text.toLowerCase();
  // only when it's about a set ("each", "one by one"), so "don't submit until I say so" isn't a pace
  if (/\b(one (at a|by) (time|one)|(stop|pause|wait) after (each|every)|after (each|every) (one|question|problem))\b/.test(t)) return "one";
  if (/\b(non-?stop|straight through|all at once|without stopping|don'?t stop|back to back)\b/.test(t)) return "all";
  return null;
}

/** The set to work: what's on screen in order, or exactly the range they asked for (off-screen ones get found). (pure) */
export function problemSet(visible: Problem[], range: { from: number; to: number } | null): Problem[] {
  const seen = inOrder(visible);
  if (!range) return seen;
  const out: Problem[] = [];
  // every visible part of a number (3a, 3b) stays; a number not on screen yet is found later
  for (let n = range.from; n <= range.to && out.length < 60; n++) {
    const parts = seen.filter((p) => labelNum(p.label) === n);
    out.push(...(parts.length ? parts : [{ label: String(n), box: null }]));
  }
  return out;
}
