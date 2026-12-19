// The 14 real-world assignment texts the sort bench uses (name, text as read from D2L, the right kind).
// Data only (no imports) so unit tests can read the list without loading the bench.
export const SORT_CASES: [string, string, "writing" | "problems" | "other"][] = [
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
