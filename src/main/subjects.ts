// What a class is about, by its name, and the colors classes get. Pure: the windows use it too (home/base/firstLogic.ts).
export type Subject = "math" | "stats" | "science" | "english" | "history" | "language" | "cs" | "business" | "arts" | "other";
/** The most classes kept. More than anyone takes at once; nothing else counts on the number. */
export const MAX_CLASSES = 12;
export const COLORS = ["#a78bfa", "#38bdf8", "#34d399", "#f472b6", "#fbbf24", "#fb923c", "#60a5fa"];
export const SUBJECT_WORDS: Record<Subject, RegExp> = {
  stats: /\b(stats?|statistics|probability|biostat)/i,
  math: /\b(math|calc(ulus)?|algebra|trig|geometry|precalc|linear algebra|differential)/i,
  science: /\b(bio(logy)?|chem(istry)?|physics|anatomy|science|geology|astronomy|neuro|lab)\b/i,
  english: /\b(english|writing|comp(osition)?|lit(erature)?|essay|rhetoric|poetry)\b/i,
  history: /\b(history|hist|government|gov|poli ?sci|political|civics|religion|theology|philosophy)\b/i,
  language: /\b(spanish|french|german|italian|chinese|mandarin|japanese|latin|arabic|portuguese|language)\b/i,
  cs: /\b(computer science|cs|coding|programming|python|java|software)\b/i,
  business: /\b(business|econ(omics)?|accounting|finance|marketing|management|supply chain)\b/i,
  arts: /\b(art|music|design|film|theat(er|re)|drawing)\b/i,
  other: /$^/,
};
