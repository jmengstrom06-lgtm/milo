// `npm run eval:assignments` : does "Do it for me" pick the right tool? Real AI sorts 14 real-world kinds of
// assignment text (as read from D2L) into writing / problems / other. Needs ANTHROPIC_API_KEY. Fails under 90%.
import path from "node:path";
import dotenv from "dotenv";
import { sortAssignment } from "../src/main/assignmentWork";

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
  if (rate < 0.9) process.exit(1);
}
void main();
