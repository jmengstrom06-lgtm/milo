// "What's due": which window did the student ask for? The one rule for every road that reads it.

/** A week, or 7 days. Not "weekend" or "weekly", and not the seven of "17" or "twenty seven days". */
const WEEK = /\bweek\b|(?<!\d[.,]|(?:(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred(?: and)?)[ -])\b(?:7|seven) days\b/;
/** "not today or tomorrow", "not today/tomorrow": both are negated. */
const NOT_BOTH = /\bnot today(?: or |\s*\/\s*)tomorrow\b/g;
/** A "today" / "tonight" / "tomorrow" / "next week" right after one of these doesn't pick the window. */
const NOT = "(?:\\b(?:not(?: just| only)?|besides|other than|except(?: for)?|apart from|aside from|beyond|after)|n['’]t just)(?: (?:just|only|for))?";
const NEGATED = new RegExp(`${NOT} (?:today|tonight|tomorrow)\\b`, "g");
const NOT_NEXT_WEEK = new RegExp(`${NOT} next week\\b`, "g");

/** "In the next week" is the coming 7 days; "next week" on its own runs to the end of it, 14 days. */
const COMING_WEEK = /\b(?:for|during|over|in|within) the next week\b/g;

/** 14 = next week, 7 = a week, 0 = today, 1 = tomorrow, null = no window this rule decides. */
export function askedDays(text: string): 0 | 1 | 7 | 14 | null {
  const t = text.toLowerCase().replace(/\s+/g, " ").replace(COMING_WEEK, "this week").replace(NOT_NEXT_WEEK, " ");
  if (/\bnext week\b/.test(t)) return 14;
  if (WEEK.test(t)) return 7;
  const left = t.replace(NOT_BOTH, " ").replace(NEGATED, " ");
  return /\b(?:today|tonight)\b/.test(left) ? 0 : /\btomorrow\b/.test(left) ? 1 : null;
}
