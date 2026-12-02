// How a line is cut up for speaking. What the student feels is the wait for the FIRST sound, so the first piece is
// short: the first sentence, or its first clause (cut at a comma) when that sentence is long. The rest is grouped
// into fuller pieces that get made while the first one plays. Shared by the renderer (both voices) and the
// on-device CI check. (pure)

export const FIRST_MAX = 60;
export const REST_MAX = 200;

export function sentences(text: string): string[] {
  return (text.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Cut at the last ", " / "; " / ": " before `max` (a natural pause), or not at all. */
function clause(s: string, max: number): [string, string] {
  const m = [...s.slice(0, max).matchAll(/[,;:] /g)].pop();
  if (!m || m.index! < 2) return [s, ""];
  return [s.slice(0, m.index! + 1), s.slice(m.index! + 2)];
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
