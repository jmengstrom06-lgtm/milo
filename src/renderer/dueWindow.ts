// "What's due": which window did the student ask for? The one rule for every road that reads it.

/** A week, or 7 days. Not "weekend" or "weekly", and not the seven of "17" or "twenty seven days". */
const WEEK = /\bweek\b|(?<!\d[.,]|(?:(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred(?: and)?)[ -])\b(?:7|seven) days\b/;
/** "not today or tomorrow", "not today/tomorrow": both are negated. */
const NOT_BOTH = /\bnot today(?: or |\s*\/\s*)tomorrow\b/g;
/** A "today" / "tonight" / "tomorrow" right after one of these doesn't pick the window. */
const NEGATED = /(?:\b(?:not(?: just| only)?|besides|other than|except(?: for)?|apart from|aside from|beyond|after)|n['’]t just)(?: (?:just|only|for))? (?:today|tonight|tomorrow)\b/g;

/** 7 = a week, 0 = today, 1 = tomorrow, null = no window this rule decides. */
export function askedDays(text: string): 0 | 1 | 7 | null {
  const t = text.toLowerCase();
  if (WEEK.test(t)) return 7;
  const left = t.replace(NOT_BOTH, " ").replace(NEGATED, " ");
  return /\b(?:today|tonight)\b/.test(left) ? 0 : /\btomorrow\b/.test(left) ? 1 : null;
}
