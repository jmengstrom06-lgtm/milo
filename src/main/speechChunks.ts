// How a line is cut up for speaking. What the student feels is the wait for the FIRST sound, so the first piece is
// short (about 40 characters): the first sentence, or when it is longer, its first clause (cut at a comma), or
// else the words that fit (cut between words, never inside one). The rest are made while earlier ones play, so
// they stay short too (a slow Mac must finish piece N+1 before piece N ends, or there is a gap): the second piece
// is at most twice the first, later ones at most REST_MAX. Shared by the renderer (both voices) and the on-device
// CI check. (pure)

export const FIRST_MAX = 40;
export const REST_MAX = 80;
export const SECOND_MIN = 50;
const ORPHAN = 15;

export function sentences(text: string): string[] {
  // (a sentence ends only where a space follows: the dots inside "a.b@cs.tcu.edu" or "1.5" are not ends)
  return text.replace(/\s+/g, " ").trim().split(/(?<=[.!?]["')\]]*) /).filter(Boolean);
}

/** Cut at the last ", " / "; " / ": " within `max` (a natural pause); else at the last space within `max`. */
function clause(s: string, max: number): [string, string] {
  const m = [...s.slice(0, max + 1).matchAll(/[,;:] /g)].pop();
  if (m && m.index! >= 2) return [s.slice(0, m.index! + 1), s.slice(m.index! + 2)];
  const sp = s.lastIndexOf(" ", max);
  if (sp < 2) return [s, ""]; // one very long word: keep it whole
  return [s.slice(0, sp), s.slice(sp + 1)];
}

export function speechChunks(text: string, firstMax = FIRST_MAX, restMax = REST_MAX): string[] {
  const ss = sentences(text);
  if (!ss.length) return [];
  const out: string[] = [];
  // second piece: ~2x the first, but never under SECOND_MIN (a 4-letter "Hey!" must not make the next piece a
  // 3-word fragment, which sounds choppier than the wait it saves)
  const limit = () => (out.length === 1 ? Math.min(restMax, Math.max(2 * out[0].length, SECOND_MIN)) : restMax);
  let queue = [...ss];
  let open = false; // may the next text join the last piece?
  while (queue.length) {
    const s = queue.shift()!;
    if (!out.length) {
      const [head, tail] = s.length > firstMax ? clause(s, firstMax) : [s, ""];
      out.push(head);
      if (tail) queue = [tail, ...queue];
      continue;
    }
    const max = limit();
    const last = out[out.length - 1];
    if (open && last.length + 1 + s.length <= max) {
      out[out.length - 1] = `${last} ${s}`;
      continue;
    }
    // a sentence only a few characters over the limit stays whole (no one- or two-word orphan pieces)
    const [head, tail] = s.length > max + ORPHAN ? clause(s, max) : [s, ""];
    out.push(head);
    open = !tail; // a piece cut mid-sentence is full: the rest of that sentence starts the next piece
    if (tail) queue = [tail, ...queue];
  }
  return out;
}
