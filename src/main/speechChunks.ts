// How a line is cut up for speaking. What the student feels is the wait for the FIRST sound, so the first piece is
// short (about 40 characters): the first sentence, or when it is longer, its first clause (cut at a comma), or
// else the words that fit (cut between words, never inside one). The rest is grouped
// into fuller pieces that get made while the first one plays. Shared by the renderer (both voices) and the
// on-device CI check. (pure)

export const FIRST_MAX = 40;
export const REST_MAX = 200;

export function sentences(text: string): string[] {
  return (text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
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
  const [first, tail] = ss[0].length > firstMax ? clause(ss[0], firstMax) : [ss[0], ""];
  out.push(first);
  const rest = [tail, ...ss.slice(1)].filter(Boolean);
  for (const s of rest) {
    const last = out.length > 1 ? out[out.length - 1] : null;
    if (last !== null && last.length + 1 + s.length <= restMax) out[out.length - 1] = `${last} ${s}`;
    else out.push(s);
  }
  return out;
}
