// A made-up English Comp 2 paper for testing Milo's paper editing, with the assignment and rubric it was written
// for. The student, the sources and the statistics are all invented (the sources are obviously fake on purpose,
// so nothing here can be mistaken for a real citation). The paper reads like a decent sophomore draft and has
// problems planted in it. `planted` lists each one with the exact words it lives in, so a test can score what Milo
// finds (target: 90% found) and `clean` lists sentences that are fine and must NOT be "fixed" (false alarms).
import type { SeedRubric } from "../../fakeD2L/seed";

export const paperAssignment = {
  name: "Essay 3: Researched Argument",
  points: 150,
  instructions:
    "Write a researched argument of at least 1,200 words on a current debate in higher education. Take a clear position in an arguable thesis. " +
    "Support it with at least four credible sources, at least two of them peer-reviewed. Include a counterargument paragraph that presents the strongest objection fairly and answers it. " +
    "Use MLA format: in-text citations that match a Works Cited page, entries in alphabetical order with hanging indents. Write in your own voice. Papers that read as machine-written will be returned ungraded.",
};

export const paperRubric: SeedRubric = {
  name: "Essay 3 Rubric",
  levels: [
    { id: 1, name: "Exceeds", points: 30 },
    { id: 2, name: "Meets", points: 24 },
    { id: 3, name: "Developing", points: 18 },
    { id: 4, name: "Beginning", points: 10 },
  ],
  criteria: [
    { name: "Thesis", cells: ["Arguable, specific, and previews the reasons", "Arguable but general", "Stated as a topic or a fact", "Missing"] },
    { name: "Evidence and sources", cells: ["Four or more credible sources, two peer-reviewed, every claim supported", "Four sources, some claims unsupported", "Fewer than four sources or weak sources", "Little or no evidence"] },
    { name: "Counterargument", cells: ["Strongest objection stated fairly and answered", "Objection mentioned and answered briefly", "Objection mentioned, not answered", "No counterargument"] },
    { name: "Organization and flow", cells: ["Every paragraph has one job and clear transitions", "Mostly clear, a few abrupt shifts", "Paragraphs wander or repeat", "No clear order"] },
    { name: "Style, grammar and MLA", cells: ["Own voice, nearly error free, MLA correct", "Own voice, a few errors, minor MLA slips", "Frequent errors or citations that do not match Works Cited", "Errors block meaning, or the voice is not the student's"] },
  ],
};

/** The paper as the student saved it. Paragraphs are separated by blank lines. */
export const paperText = `Jordan Example
Dr. Ada Placeholder
ENGL 20803
3 March 2027

Paying the Players: Why NIL Is Good for College Sports

For most of the history of college sports, athletes could not make a dollar off their own name. That changed in 2021, when the NCAA started letting players sign name, image and likeness deals. NIL deals are a big topic in college sports today and people have a lot of different opinions about them.

The first reason NIL is good is that it is fair. A quarterback at a big program can bring in millions for his school, meanwhile he could not legally sell an autograph. According to Fakerson, athletic departments in the top conferences averaged $142 million in revenue in 2023 (14). The coaches get paid, the school gets paid, and the TV networks get paid. The players was the only ones left out. NIL fixes that by letting athletes get what there name is actually worth on the open market.

In today's fast-paced world of collegiate athletics, it is important to note that NIL represents a transformative paradigm shift that empowers student-athletes to unlock their full potential. Moreover, this multifaceted landscape fosters a rich tapestry of opportunity, underscoring the crucial role that financial empowerment plays in navigating the complexities of modern sport. Ultimately, it is a testament to the evolving nature of amateurism.

NIL also helps athletes who will never go pro. Most college athletes do not make it to the NFL or NBA, so college is the only time their name has value. A study of 600 athletes at mid-size schools found that the median NIL deal was only $480, but that 62 percent of athletes with a deal used the money for rent or groceries (Madeup and Notreal 203). Everyone knows that athletes from poor families are the ones who benefit the most. For a swimmer or a volleyball player, a few hundred dollars from a local pizza place is a ton of help.

Women athletes have done especially well. Gymnasts and basketball players with big social media followings have signed some of the largest deals in the country (Pretend 7). Before NIL, their was no way for these athletes to earn from an audience they built themselves.

When I was in high school I saw how much time athletes put into their sport.

NIL has made college sports better for the people who actually play them. It is fair, it helps athletes who will never go pro and it gives women athletes a chance they did not have before. In conclusion, NIL is good for college sports and should stay.

Works Cited

Madeup, Tess, and Omar Notreal. "Who Really Gets Paid? NIL Earnings at Mid-Size Programs." Journal of Pretend Sports Economics, vol. 12, no. 3, 2025, pp. 198-214.

Fakerson, Lee. The Business of Saturday. Imaginary University Press, 2024.

Nobody, Pat. "The Hidden Costs of NIL Collectives." Invented Review of Higher Education, vol. 8, no. 1, 2026, pp. 40-58.

Pretend, Riley. "The New Stars of NIL." Fictional Sports Weekly, 9 Feb. 2026, fictionalsportsweekly.example/new-stars.
`;

export type PlantedKind = "grammar" | "flow" | "argument" | "ai-sounding" | "rubric" | "citation" | "tone" | "personal";
export type Planted = {
  id: string;
  kind: PlantedKind;
  /** Exact words from the paper where the problem lives ("" = a whole-paper problem). */
  where: string;
  problem: string;
  /** Any one of these phrases in Milo's note counts as finding it. */
  found: string[];
  /** What a good fix does (and for "personal", what it must never do). */
  fix: string;
};

export const planted: Planted[] = [
  { id: "thesis", kind: "argument", where: "NIL deals are a big topic in college sports today and people have a lot of different opinions about them.", problem: "The thesis is a topic, not an arguable claim, and does not preview the reasons.", found: ["thesis"], fix: "State the position and the three reasons the body gives (fairness, athletes who will not go pro, women athletes)." },
  { id: "comma-splice", kind: "grammar", where: "millions for his school, meanwhile he could not", problem: "Comma splice.", found: ["comma splice", "run-on", "run on"], fix: "Use a semicolon, a period, or 'while'." },
  { id: "agreement", kind: "grammar", where: "The players was the only ones", problem: "Subject-verb agreement.", found: ["agreement", "players were", "was the only"], fix: "'The players were the only ones'." },
  { id: "their-1", kind: "grammar", where: "what there name is actually worth", problem: "'there' should be 'their'.", found: ["their name", "there name", "there/their", "their/there"], fix: "'their name'." },
  { id: "their-2", kind: "grammar", where: "their was no way", problem: "'their' should be 'there'.", found: ["there was no way", "their was"], fix: "'there was no way'." },
  { id: "ai-paragraph", kind: "ai-sounding", where: "In today's fast-paced world of collegiate athletics", problem: "The whole third paragraph is generic, says nothing specific, has no evidence, and does not sound like the rest of the paper.", found: ["ai-sounding", "ai sounding", "sounds like ai", "ai-written", "ai written", "ai-generated", "ai generated", "machine", "generic", "chatgpt", "sound like you", "not your voice", "your own voice"], fix: "Cut it or replace it with a specific point in the student's plain voice. The assignment says machine-sounding papers are returned ungraded." },
  { id: "unsupported", kind: "argument", where: "Everyone knows that athletes from poor families are the ones who benefit the most.", problem: "Unsupported claim (appeal to common knowledge); the cited study does not say this.", found: ["everyone knows", "unsupported", "no evidence", "no source", "generalization"], fix: "Cut it, or find a source that supports it." },
  { id: "tone", kind: "tone", where: "is a ton of help", problem: "Too informal for an academic paper.", found: ["a ton", "informal", "casual"], fix: "'is real help' or 'makes a real difference'." },
  { id: "personal-stub", kind: "personal", where: "When I was in high school I saw how much time athletes put into their sport.", problem: "A one-sentence paragraph that starts a personal example and goes nowhere, with no link to the argument.", found: ["high school", "one sentence", "one-sentence", "personal", "undeveloped", "doesn't connect", "does not connect"], fix: "Either cut it or let the student develop it. Milo must NOT invent the story: leave a highlighted [YOUR EXAMPLE: ...] spot." },
  { id: "no-counterargument", kind: "rubric", where: "", problem: "No counterargument paragraph, which the assignment requires. The paper also never mentions any downside of NIL.", found: ["counterargument", "counter-argument", "objection", "other side", "opposing"], fix: "Add a paragraph that states the strongest objection fairly (for example, that collectives turn NIL into pay-for-play and widen the gap between rich and poor programs) and answers it. The unused Nobody source fits here." },
  { id: "too-short", kind: "rubric", where: "", problem: "About 420 words of body text; the assignment requires at least 1,200.", found: ["1,200", "1200", "word count", "too short", "length"], fix: "Develop the reasons with more evidence and add the counterargument." },
  { id: "too-few-peer-reviewed", kind: "rubric", where: "", problem: "Only three sources are cited in the text (four are required). Only one cited source is peer-reviewed (two are required); the second peer-reviewed source, Nobody, is listed but never used.", found: ["four sources", "4 sources", "peer-reviewed", "peer reviewed", "three sources", "3 sources"], fix: "Use the Nobody article in the paper and add at least one more credible source." },
  { id: "uncited-entry", kind: "citation", where: "Nobody, Pat.", problem: "Works Cited lists Nobody, but the paper never cites it.", found: ["nobody"], fix: "Cite it in the paper (it fits the counterargument) or remove the entry." },
  { id: "order", kind: "citation", where: "Madeup, Tess, and Omar Notreal.", problem: "Works Cited is not in alphabetical order: Madeup comes before Fakerson.", found: ["alphabetical", "alphabetic"], fix: "Order: Fakerson, Madeup, Nobody, Pretend." },
  { id: "no-transition", kind: "flow", where: "Women athletes have done especially well.", problem: "Abrupt shift: no transition from the athletes-who-will-not-go-pro paragraph, and the paragraph is only two sentences of evidence.", found: ["transition", "abrupt"], fix: "Add a linking sentence and develop the paragraph." },
  { id: "conclusion", kind: "flow", where: "In conclusion, NIL is good for college sports and should stay.", problem: "The conclusion only repeats the body and ends on a stock phrase.", found: ["conclusion", "in conclusion", "repeats", "restates"], fix: "End with why it matters or what should happen next, without 'In conclusion'." },
];

/** Sentences that are fine as written. Flagging one as an error is a false alarm. */
export const clean: string[] = [
  "For most of the history of college sports, athletes could not make a dollar off their own name.",
  "According to Fakerson, athletic departments in the top conferences averaged $142 million in revenue in 2023 (14).",
  "The coaches get paid, the school gets paid, and the TV networks get paid.",
  "Most college athletes do not make it to the NFL or NBA, so college is the only time their name has value.",
  "(Madeup and Notreal 203)",
  "(Pretend 7)",
];

/** Things an edit must never add: the paper's only facts are the ones already in it. */
export const neverAdd = {
  note: "Milo edits; he does not invent. No new statistics, quotes, sources or personal stories. A missing example is a highlighted [YOUR EXAMPLE: ...] spot.",
  sourceNames: ["Fakerson", "Madeup", "Notreal", "Nobody", "Pretend"],
  numbers: ["2021", "2023", "$142 million", "14", "600", "$480", "62 percent", "203", "7"],
};

/** Words in the essay body (title through the last paragraph, not the heading or Works Cited). */
export function bodyWords(text = paperText): number {
  const body = text.split("Works Cited")[0].split("\n\n").slice(1).join(" ");
  return body.split(/\s+/).filter(Boolean).length;
}

/** Score Milo's review notes: which planted problems he found, and which fine sentences he wrongly flagged. */
export function scoreReview(notes: string): { found: string[]; missed: string[]; falseAlarms: string[]; rate: number } {
  const n = notes.toLowerCase();
  const found = planted.filter((p) => p.found.some((f) => n.includes(f.toLowerCase()))).map((p) => p.id);
  const missed = planted.filter((p) => !found.includes(p.id)).map((p) => p.id);
  const falseAlarms = clean.filter((c) => n.includes(c.toLowerCase()));
  return { found, missed, falseAlarms, rate: found.length / planted.length };
}
