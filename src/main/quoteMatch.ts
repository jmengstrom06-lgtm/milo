// Do these words stand in this text? The one rule behind "from your class": the receipt (studyItems.ts) and the mark on
// the page (renderer/kit/Receipt.tsx) use the same one. Letter for letter, after tidying both sides the same way.
// Pure, no imports: the window uses it too.

/** One written sign with its accents: normalized alone, it gives what the whole text gives. */
const SIGN = /[\u1100-\u11ff]+|\P{M}\p{M}*|\p{M}+/gu;
const LETTER = /[\p{L}\p{N}]/u;
/** Chinese and Japanese are written without spaces: a sign is a word, and a word can end anywhere. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;

const plain = (sign: string) => {
  if (sign.length === 1 && sign < "\x7f") return sign.toLowerCase();
  return sign
    .normalize("NFKC")
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "") // soft hyphens and signs without a width
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .toLowerCase();
};

/** The tidied text, and the place in the real one that each of its characters comes from. */
type Tidied = { text: string; from: number[]; to: number[] };
/** A hyphen at the end of a line goes ("inven-/tory" is one word), or with `keep` stays: it was the word's own
 *  ("cost-/benefit") or a dash. */
function tidied(raw: string, keep = false): Tidied {
  const at: { c: string; from: number; to: number }[] = [];
  for (const m of raw.matchAll(SIGN)) for (const c of plain(m[0]).split("")) at.push({ c, from: m.index, to: m.index + m[0].length });
  const out: typeof at = [];
  for (let i = 0; i < at.length; i++) {
    let end = i + 1;
    while (end < at.length && /\s/.test(at[end].c)) end++;
    if (at[i].c === "-" && at.slice(i + 1, end).some((x) => x.c === "\n")) {
      if (keep) for (const c of LETTER.test(out[out.length - 1]?.c ?? "") ? "-" : "- ") out.push({ ...at[i], c });
      i = end - 1;
    } else if (!/\s/.test(at[i].c)) out.push(at[i]);
    else if (out.length && out[out.length - 1].c !== " ") out.push({ ...at[i], c: " " });
  }
  while (out.length && out[out.length - 1].c === " ") out.pop();
  return { text: out.map((x) => x.c).join(""), from: out.map((x) => x.from), to: out.map((x) => x.to) };
}

/** The same words written the same way: one space, straight quotes, plain dashes, lower case. */
export const tidy = (s: string): string => tidied(String(s ?? "")).text;
export const wordCount = (s: string): number => (s.match(WORDS) ?? []).length;

/** A quote this long may have been cut off inside its last word. */
const LONG = 200;
/** May a quote begin or end between the characters at i - 1 and i? Not inside a word or a number: "legal to do" does not
 *  stand in "illegal to do", nor "deductible" in "non-deductible", nor "5 percent" in "2.5 percent". */
function edge(t: Tidied, raw: string, i: number): boolean {
  const is = (k: number) => k >= 0 && k < t.text.length && LETTER.test(t.text[k]) && !NO_SPACES.test(t.text[k]);
  const joins = (k: number) => is(k - 1) && is(k + 1) && (/[-‐‑]/.test(raw[t.from[k]] ?? "") || (/[.,]/.test(t.text[k]) && /\d/.test(t.text[k - 1]) && /\d/.test(t.text[k + 1])));
  return !(is(i - 1) && is(i)) && !joins(i - 1) && !joins(i);
}

/** Where the quote's words stand in the text: the place of the first match, whole words only. Null: they don't. */
export function placeOf(raw: string, quote: string): { from: number; to: number } | null {
  const q = tidy(quote);
  if (!q) return null;
  for (const keep of [false, true]) {
    const t = tidied(raw, keep);
    for (let i = t.text.indexOf(q); i >= 0; i = t.text.indexOf(q, i + 1)) {
      if (!edge(t, raw, i)) continue;
      let end = i + q.length;
      if (!edge(t, raw, end)) {
        const whole = q.length < LONG ? -1 : t.text.lastIndexOf(" ", end - 1);
        if (whole <= i) continue;
        end = whole;
      }
      return { from: t.from[i], to: t.to[end - 1] };
    }
    if (!/[-‐‑‒–—―−－]\s*\n/.test(raw)) break; // no line ends on a hyphen: the other reading is the same
  }
  return null;
}
