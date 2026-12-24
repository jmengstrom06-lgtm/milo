import { describe, expect, it, vi } from "vitest";
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
import { asksOwnProcess, forPart, madeUpOwn, ownClaim, ownProcessSpec, processSpot } from "../src/main/noMadeUp";

// The builder's own second list (the first is in noMadeUp.test.ts): kinds of real student papers, by hand.

// Milo's text in a part with no answer: nothing here says what the student did
const LEFT_ALONE = [
  // general "we"
  "When we need feedback, we rarely ask for it.",
  "As a society, we moved from farms to offices in two generations.",
  "We have known since the 1930s that attention changes behavior.",
  "We used to think that money was the main driver of effort.",
  "We are often told that conflict is bad for teams.",
  "The lesson is that we should measure what we want to improve.",
  "Feedback tells us where we stand.",
  // the paper about itself
  "As I have argued above, the resource-based view explains more.",
  "In the previous section, I compared two views of culture.",
  "I have argued that structure follows strategy.",
  "The option I recommend costs the least.",
  "I agree with Porter (1980) that cost leadership is fragile.",
  "In this brief, I recommend a trayless dining pilot.",
  // the course's own material
  "Expectancy theory, which we covered in class, links effort to reward.",
  "Agency theory, as we discussed in lecture, assumes self-interest.",
  // cited studies and their words
  "Deci et al. (2017) found that we respond to autonomy.",
  "The authors searched four databases and coded 212 papers (Park & Diaz, 2019).",
  "Kahneman (2011) showed that we relied on shortcuts even when stakes were high.",
  'A picker said, "I checked the board every morning and I felt proud" (Ortiz, 2020).',
  "“We never saw the numbers,” one manager recalled (Hughes, 2016).",
  "Participants were selected from two campuses and were paid $10 (Reed, 2022).",
  "The research began in 1927 at the Hawthorne plant.",
  // hypotheticals
  "Suppose I ran a small bakery and sales dropped.",
  "If we posted the numbers daily, the team would see the gap.",
  "Consider a manager who asked for feedback and never used it.",
  "Even if I offered a bonus, the effect would fade.",
  // names that only look like "I"
  "World War I ended in 1918 and reshaped labor markets.",
  "Phase I trials showed few side effects.",
  "A Type I error occurred in both samples.",
  // lab and report language with nobody in it
  "The solution turned pink at a pH of 8.2.",
  "Table 2 lists the measured values.",
  "Sources of food waste were identified by the campus audit.",
];

// Milo's text in a part with no answer: each says the student did, felt or learned something
const MADE_UP = [
  "We titrated the acid three times and averaged the results.",
  "My lab partner recorded the temperature every minute.",
  "I calibrated the scale before each trial.",
  "Our team built a prototype in two weeks.",
  "Our group's first meeting ran long because nobody led it.",
  "My roommate and I split the interviews.",
  "During my internship, I noticed that nobody read the memos.",
  "Looking back, I wish I had asked for help sooner.",
  "Only then did I realize how much the schedule mattered.",
  "I, like many students, struggled with the statistics.",
  "The class taught me to question averages.",
  "What I found most useful was the section on limits.",
  "I didn't expect the results to differ so much.",
  "I couldn't find a recent study on governance.",
  "I read the Locke article twice (Locke & Latham, 2002).",
  "The feedback made me rethink my argument.",
  "My sources came mostly from the library.",
  "We've worked together since freshman year.",
  "I spent most of the week on the leadership entry.",
  "I put the articles in a table and compared their samples.",
  "For this entry, I relied on the textbook and two articles.",
];

// the student's answered story (kept as theirs), and what a writer adds to it
const SAID: [string, string[], string[]][] = [
  [
    "I tutor math at the campus center. A freshman kept skipping sessions, so I started texting her the night before and gave her one small goal each week. She passed with a B and I felt proud.",
    ["I tutor math at the campus center, where one freshman kept skipping sessions.", "I started texting her the night before each session.", "I gave her one small goal each week, and she passed with a B.", "I felt proud, and I learned that small goals work.", "Looking back, I was applying goal-setting theory before I knew its name."],
    ["I then searched Google Scholar for studies on small goals.", "I chose two studies that matched her situation.", "Each source was checked against its abstract."],
  ],
  [
    "For our group project four of us split the slides. I made the schedule in a spreadsheet. Two people missed the deadline and I ended up redoing their slides the night before.",
    ["Four of us split the slides, and I made the schedule in a spreadsheet.", "Two people missed the deadline, so I redid their slides the night before.", "We never talked about what went wrong.", "I resented the extra work.", "Our group met the deadline, but only because I stayed up."],
    ["I read several peer-reviewed articles on social loafing before the meeting.", "We verified every citation in the deck.", "I drafted this entry in two passes."],
  ],
  [
    "Lab notes: we heated 50 mL of water to 80 C, added 5 g of salt, stirred for 2 minutes, measured temperature three times: 79.1, 78.8, 78.9. My partner timed it.",
    ["We heated 50 mL of water to 80 C and added 5 g of salt.", "We measured the temperature three times.", "My partner timed each step while I stirred.", "I recorded 79.1, 78.8 and 78.9."],
    ["We compared our values with three published studies.", "I consulted the textbook chapter on solubility."],
  ],
];

describe("a part with no answer", () => {
  it("60 sentences or more in this file", () => expect(LEFT_ALONE.length + MADE_UP.length + SAID.flatMap((x) => [...x[1], ...x[2]]).length).toBeGreaterThanOrEqual(60));
  it.each(LEFT_ALONE.map((s) => [s]))("left alone: %s", (s) => expect(madeUpOwn(`Motivation is a wide field. ${s} Two views dominate it.`)).toEqual([]));
  it.each(MADE_UP.map((s) => [s]))("marked: %s", (s) => expect(madeUpOwn(`Motivation is a wide field. ${s} Two views dominate it.`)).toEqual([s]));
  it("a hypothetical carried into the next sentence is still one", () => expect(ownClaim("I posted a daily target.", "Suppose I managed five pickers.")).toBe(false));
  it("a quote over two sentences is all the speaker's", () => expect(madeUpOwn('One nurse said, "I checked each chart. I never trusted the screen" (Kim, 2018).')).toEqual([]));
});

const KITCHEN = "I work at my uncle's restaurant. Last fall we ran out of inventory every Friday, so I started a paper checklist and asked each cook to count at 4pm. Waste dropped and my uncle was happy.";
const KITCHEN_STORY = ["I sorted the orders by date before the shift.", "I used the checklist to track each source of waste.", "I drafted a new count sheet for the cooks.", "I found the source of the problem in the walk-in.", "I searched the storeroom for missing cases.", "I checked the references of two new cooks.", "I made an entry in the log each night.", "I revised the checklist after a week.", "We put the articles we no longer sold in storage."];

describe("a part the student answered", () => {
  it.each(KITCHEN_STORY.map((s) => [s]))("a work story with words that only sound like research: %s", (s) => expect(madeUpOwn(s, KITCHEN)).toEqual([]));
  for (const [said, theirs, added] of SAID) {
    it.each(theirs.map((s) => [s]))("theirs: %s", (s) => expect(madeUpOwn(s, said)).toEqual([]));
    it.each(added.map((s) => [s]))("added by the writer: %s", (s) => expect(madeUpOwn(s, said)).toEqual([s]));
  }
  it("their story retold in another part is still theirs", () => {
    const s = "At the campus center, I gave a freshman one small goal each week.";
    expect(madeUpOwn(s, "", SAID[0][0])).toEqual([]);
    expect(madeUpOwn(s)).toEqual([s]);
  });
});

describe("which part is the student's process", () => {
  const p = (heading: string, goal: string, components: string[] = []) => ({ heading, goal, components });
  it.each([
    p("The marketing research process", "Explain the five steps of the marketing research process."),
    p("Process memo", "Recommend a better order process for the warehouse."),
    p("AI use in healthcare", "Analyze how hospitals use AI for triage."),
    p("Leadership reflection", "Describe a time you led a team, what you did and what you learned."),
    p("Integrative synthesis", "Connect the six topics and describe how you found your sources."),
    p("Conclusion", "Describe how you found your sources and summarize the six topics."),
    p("Topic entry", "Explain the theory.", ["Define it", "Synthesize two sources", "Note how you found your sources"]),
    p("Search strategy", "Recommend a paid search strategy for the client."),
    p("Methods", "Describe how participants were sampled in both studies."),
    p("Application", "Explain how you used feedback at work and why you chose that approach."),
  ])("an ordinary part: $heading / $goal", (x) => expect(asksOwnProcess(x)).toBe(false));
  it.each([
    p("Research Process Note", ""),
    p("Procedure", "What you did, step by step."),
    p("Procedure: what you did", "Write it step by step."),
    p("My research process", "Explain where I searched."),
  ])("theirs: $heading / $goal", (x) => expect(asksOwnProcess(x)).toBe(true));
  // (Dec 24, N3: nobody in it is "you" or "your", or a bare heading whose goal asks nothing of them; were "theirs")
  it.each([
    p("AI disclosure statement", "State the tools."),
    p("Closing note", "A short note on how the sources were found and checked."),
    p("Part 8: Research process note (250 words)", "Close the journal."),
  ])("not surely theirs: $heading / $goal", (x) => expect(asksOwnProcess(x)).toBe(false));
  it("a lab procedure gets its own question, not the one about sources", () => {
    const s = ownProcessSpec({ parts: [{ ...p("Procedure", "What you did, step by step."), words: 200, sources: 0, experience: false }], questions: [] as { id: string; question: string; hint: string; part: string }[] });
    expect(s.questions[0].question).toMatch(/what did you do/i);
    expect(forPart(s.questions[0], s.parts[0])).toBe(true);
  });
  it("no searches ran: the spot claims none", () => expect(processSpot(p("Research process note", "How you found sources."), { searches: [], kept: 0 })).not.toMatch(/Milo/));
});
