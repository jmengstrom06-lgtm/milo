// `npm run eval:assignments` : does "Do it for me" pick the right tool? Real AI sorts 14 real-world kinds of
// assignment text (as read from D2L) into writing / problems / other. Needs ANTHROPIC_API_KEY. Fails under 90%.
import path from "node:path";
import dotenv from "dotenv";
import { sortAssignment } from "../src/main/assignmentWork";
import { buildSpec, lastSpecError } from "../src/main/assignmentSpec";
import { notAssignmentText, writePartFull, writeToSpec } from "../src/main/assignmentWriter";
import { ruleSort } from "../src/main/assignmentWork";
import { MARKER, countWords } from "../src/main/paperFormat";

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
  // Writing one full part (Nov 28: parts came back 0-133 of 825 words). Needs its full length, its structure,
  // the given sources cited, and a marked spot (never an invented story) when the student gave no experience.
  const writeFails: string[] = [];
  const sp = await buildSpec(JOURNAL);
  if (sp) {
    const part = { ...sp.parts[0], heading: "Topic 1 (OB): Motivation", goal: "Explain motivation (goal-setting theory), synthesize research, apply it to a real situation.", searches: [] as string[] };
    const srcs = [
      { kind: "article" as const, title: "Building a practically useful theory of goal setting and task motivation", authors: ["Edwin A. Locke", "Gary P. Latham"], year: 2002, container: "American Psychologist", url: "https://doi.org/10.1037/0003-066X.57.9.705", notes: "A 35-year review of goal-setting research: specific, difficult goals lead to higher performance than vague 'do your best' goals; effects work through attention, effort, persistence and strategy; moderated by commitment, feedback, task complexity and ability." },
      { kind: "article" as const, title: "Self-determination theory in work organizations: The state of a science", authors: ["Edward L. Deci", "Anja H. Olafsen", "Richard M. Ryan"], year: 2017, container: "Annual Review of Organizational Psychology and Organizational Behavior", url: "https://doi.org/10.1146/annurev-orgpsych-032516-113108", notes: "Autonomous motivation (intrinsic and well-internalized) predicts performance, wellbeing and persistence better than controlled motivation; managers support it through autonomy, competence and relatedness need satisfaction." },
    ];
    for (const [label, exp] of [["no experience given", ""], ["with the student's experience", "I work at my family's fastener company. Last summer our warehouse team kept missing same-day ship targets. I suggested we post a daily target per picker and review it at 2pm."]] as const) {
      const t0 = Date.now();
      const text = await writePartFull(JOURNAL, sp, part, 0, srcs, exp, "");
      const w = countWords(text);
      const why =
        w < part.words * 0.9 ? `${w} of ${part.words} words` :
        !/Locke/.test(text) || !/Deci/.test(text) ? "didn't cite both sources" :
        !exp && !/\[YOUR EXAMPLE:/.test(text) ? "no marked spot for the student's example" :
        exp && !/warehouse|picker|ship/i.test(text) ? "didn't use the student's experience" :
        exp && /\[YOUR EXAMPLE:/.test(text) ? "left a blank despite the experience" :
        notAssignmentText(text) ? "talked to the student instead of writing" :
        /\*\*|^\s*[-*]\s/m.test(text) ? "markdown in the paper" : true;
      console.log(`${why === true ? "PASS" : "FAIL"} write: ${label} -> ${w} words in ${((Date.now() - t0) / 1000).toFixed(0)}s${why === true ? "" : `\n   !! ${why}`}`);
      if (why !== true) writeFails.push(label);
    }
  } else writeFails.push("no spec to write from");
  console.log(`Write: ${2 - writeFails.length}/2`);
  // End to end, like Jake's Nov 28 run: the journal is sorted as writing by rule, specced, and written whole
  // (all parts at once, 3 at a time) into a doc, then checked against every requirement.
  let e2e: true | string = "no spec";
  const route = ruleSort("Journaling/Research Assignment", JOURNAL);
  if (route !== "writing") e2e = `sorted as ${route}`;
  else if (sp) {
    const t0 = Date.now();
    let made: { title: string; paras: { text: string; role: string }[] } | null = null;
    const answers: Record<string, string | string[]> = {};
    const q0 = sp.questions[0];
    if (q0) answers[q0.id] = "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets. I suggested a posted daily target per picker and a 2pm check-in; misses dropped within two weeks.";
    const r = await writeToSpec(JOURNAL, sp, answers, { onProgress: () => {}, makeDoc: async (title, paras) => ((made = { title, paras }), { url: "doc://test" }) });
    const secs = Math.round((Date.now() - t0) / 1000);
    const headings = (made as { paras: { role: string }[] } | null)?.paras.filter((p) => p.role === "heading").length ?? 0;
    const failed = r.checks.filter((c) => !c.ok && !/spot/.test(c.label)).map((c) => c.label);
    const talked = r.texts.findIndex((t) => notAssignmentText(t) || /\*\*/.test(t));
    if (talked >= 0) failed.push(`part ${talked + 1} has chat text or markdown`);
    if (r.placeholders && !(made as { paras: { text: string }[] } | null)?.paras.some((p) => p.text.match(MARKER))) failed.push("marked spots not in the doc");
    e2e = headings < sp.parts.length ? `${headings} headings for ${sp.parts.length} parts` : r.words < sp.totalWords * 0.9 ? `${r.words} of ${sp.totalWords} words` : r.sources < sp.sourceRule.minTotal ? `${r.sources} sources (needs ${sp.sourceRule.minTotal})` : failed.length ? failed.join("; ") : secs > 420 ? `too slow: ${secs}s` : true;
    console.log(`   per part: ${r.checks.map((c) => c.label).join(" | ")}`);
    console.log(`${e2e === true ? "PASS" : "FAIL"} end to end: ${r.words} words, ${r.sources} sources, ${r.placeholders} marked spots, ${secs}s${e2e === true ? "" : `\n   !! ${e2e}`}`);
  }
  if (rate < 0.9 || specFails.length || writeFails.length || e2e !== true) process.exit(1);
}
void main();
