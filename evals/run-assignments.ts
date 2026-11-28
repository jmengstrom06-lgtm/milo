// `npm run eval:assignments` : does "Do it for me" pick the right tool? Real AI sorts 14 real-world kinds of
// assignment text (as read from D2L) into writing / problems / other. Needs ANTHROPIC_API_KEY. Fails under 90%.
import path from "node:path";
import dotenv from "dotenv";
import { sortAssignment } from "../src/main/assignmentWork";
import { buildSpec, lastSpecError } from "../src/main/assignmentSpec";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const C = { id: 1, name: "Class", short: "Class", code: "", subject: "" };
const CASES: [string, string, "writing" | "problems" | "other"][] = [
  ["Journaling/Research Assignment", "Instructions:\nKeep a weekly journal connecting class concepts (motivation, team dynamics, leadership) to your own experience. Then research one organization and write 2-3 pages on how it applies one concept. Cite 2 sources in APA.", "writing"],
  ["Reflection 3", "Instructions:\nIn 500 words, reflect on the guest lecture. What surprised you, and how will it change how you study?", "writing"],
  ["Persuasive Essay", "Write a 4-page persuasive essay on a policy issue. MLA format, at least 3 scholarly sources.", "writing"],
  ["Lab Report 4", "Write a lab report on the titration lab: introduction, methods, results with your data table, discussion. 3-5 pages.", "writing"],
  ["Memo to Management", "Write a one-page memo to your manager recommending a scheduling change. Use memo format.", "writing"],
  ["Problem Set 7", "Complete problems 1-12 from Chapter 7 (sampling distributions). Show all work. Upload as one PDF.", "problems"],
  ["Homework 5", "Answer the following: 1) Define opportunity cost. 2) Compute the elasticity for the table below. 3) Graph the shift in supply when input costs rise.", "problems"],
  ["Worksheet: Mineral ID", "Fill in the attached worksheet identifying each mineral's hardness, luster and cleavage.", "problems"],
  ["Accounting Exercises", "Complete exercises E4-2 through E4-9. Prepare the journal entries and the trial balance.", "problems"],
  ["Group Presentation", "With your team, prepare a 10-minute slide presentation on a company's strategy and present in class Week 14.", "other"],
  ["MyLab Homework 9", "Complete Homework 9 in MyLab Statistics (link in Content). Due Sunday.", "other"],
  ["Video Introduction", "Record a 2-minute video introducing yourself and upload it.", "other"],
  ["Short Answer Questions", "Answer each question in 3-4 sentences: 1. What is groupthink? 2. Give an example of social loafing. 3. How can a leader reduce conflict?", "problems"],
  ["Article Summary", "Find a recent news article about leadership and write a 300-word summary and response.", "writing"],
];
type Sp = NonNullable<Awaited<ReturnType<typeof buildSpec>>>;
const JOURNAL = `Assignment: Journaling/Research Assignment (Organizational Behavior and Strategy)
Instructions:
Complete the journaling and research assignment as described in the syllabus.

What the syllabus says about it:
Final submission: Friday, Dec. 4, by 11:59 p.m. 300 points.
Core deliverable: six topic entries (three organizational behavior and three strategy topics chosen from the assigned reading), each three full content pages, plus a two-page integrative synthesis and application plan.
Research minimum: at least two qualifying peer-reviewed sources per topic and at least 12 distinct qualifying sources across the journal. The assigned textbooks may be cited but don't count toward the minimum.
Each three-page topic entry must have: Frame and explain (about 25%): define the topic, name the theory, distinguish it from related ideas, state the management question. Synthesize research (about 35%): use two or more sources as a conversation, comparing findings, methods, limits; not one paragraph per article. Apply and test (about 40%): a specific present or future situation from your own life or work; what you did or will do differently, why the evidence supports it, an obstacle or ethical concern, and an observable indicator of progress.
A strong application covers context, mechanism, action, indicator and boundary. Use pseudonyms; protect privacy.
Assigned reading topics: OB: individual differences and perception; motivation; teams and group behavior; leadership; power and politics; organizational culture; decision making; conflict and negotiation. Strategy: strategic analysis and the external environment; internal resources and capabilities; business-level strategy; corporate-level strategy; governance; global strategy.
AI policy: AI may only be used to find peer-reviewed articles and for grammar help (e.g. Grammarly).`;
const SPECS: [string, string, (s: Sp) => true | string][] = [
  [
    "journal from a syllabus (6 entries + synthesis, 12 sources, topic choices, real experiences)",
    JOURNAL,
    (s) =>
      s.parts.length < 7 ? `only ${s.parts.length} parts` :
      s.totalWords < 4500 ? `only ${s.totalWords} words` :
      s.sourceRule.minTotal < 12 ? `min sources ${s.sourceRule.minTotal}` :
      !s.sourceRule.scholarly ? "didn't require peer-reviewed" :
      !s.choices.length ? "no topic choices" :
      !s.questions.length ? "didn't ask for the student's experiences" :
      !/grammar|grammarly|articles/i.test(s.aiPolicy) ? "missed the AI policy" :
      !s.parts.some((p) => p.components.some((c) => /35/.test(c))) ? "lost the 25/35/40 structure" : true,
  ],
  [
    "short reflection (no research, needs experience)",
    "Assignment: Reflection 3\nInstructions:\nIn 500 words, reflect on Tuesday's guest lecture: what surprised you and how it will change how you work in teams.",
    (s) => (s.totalWords < 400 || s.totalWords > 650 ? `${s.totalWords} words` : !s.questions.length ? "didn't ask what the student experienced" : s.sourceRule.minTotal > 0 ? "invented a source requirement" : true),
  ],
  [
    "research paper with no personal content",
    "Assignment: Policy Brief\nInstructions:\nWrite a 1,500-word policy brief in APA on reducing food waste in college dining, using at least 5 scholarly sources. Sections: summary, background, options, recommendation.",
    (s) => (s.style !== "APA" ? "style" : s.sourceRule.minTotal < 5 ? `sources ${s.sourceRule.minTotal}` : s.parts.length < 4 ? `${s.parts.length} parts` : s.questions.length > 1 ? "asked for personal input it doesn't need" : true),
  ],
];

async function main() {
  let pass = 0;
  const out = await Promise.all(CASES.map(async ([name, text, want]) => {
    const s = await sortAssignment({ kind: "assignment", course: C, name, due: null, url: "", text: `Assignment: ${name}\n\n${text}` });
    return { name, want, got: s.type, why: s.why };
  }));
  for (const o of out) {
    const ok = o.got === o.want;
    if (ok) pass++;
    console.log(`${ok ? "PASS" : "FAIL"} ${o.name}: ${o.got}${ok ? "" : ` (wanted ${o.want})`} - ${o.why}`);
  }
  const rate = pass / CASES.length;
  console.log(`\nAssignment sorting: ${pass}/${CASES.length} (${Math.round(rate * 100)}%)`);
  // Following the instructions: a syllabus-style brief must become the exact spec (not a short generic paper)
  const specFails: string[] = [];
  for (const [label, brief, check] of SPECS) {
    const sp = await buildSpec(brief);
    const why = sp ? check(sp) : `no spec (${lastSpecError})`;
    console.log(`${why === true ? "PASS" : "FAIL"} spec: ${label}${sp ? ` -> ${sp.parts.length} parts, ${sp.totalWords} words, ${sp.sourceRule.minTotal} sources (scholarly ${sp.sourceRule.scholarly}), ${sp.choices.length} choices, ${sp.questions.length} questions` : ""}${why === true ? "" : `\n   !! ${why}`}`);
    if (why !== true) specFails.push(label);
  }
  console.log(`Spec: ${SPECS.length - specFails.length}/${SPECS.length}`);
  if (rate < 0.9 || specFails.length) process.exit(1);
}
void main();
