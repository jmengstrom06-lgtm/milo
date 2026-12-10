// Practice lines for the sorter (Dec 9): the small on-Mac judge that decides, during a lesson, whether a line said
// WITHOUT "Milo" is meant for him ("lesson") or is everyday talk in the room ("room"). Word lists could not tell
// "why do we debit prepaid insurance" from "why did the bank debit me twice" (four reviews, PR #168).
//
// Every line here is written for this file: no student's words, no recordings. Deterministic (same output each run).
// Run: node tools/sorter/makeData.mjs  ->  tools/sorter/lines.jsonl  ({ text, label, subject, kind })
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const add = (text, label, subject, kind) => out.push({ text, label, subject, kind });

// ---- class words by subject (Jake's spring classes + the stats he had) ----
const SUBJECTS = {
  accounting: ["debit", "credit", "prepaid insurance", "accrued wages", "depreciation", "the adjusting entry", "unearned revenue", "the journal entry", "FIFO", "LIFO", "cost of goods sold", "the trial balance", "retained earnings", "accounts receivable", "salvage value", "straight-line depreciation", "the balance sheet", "the income statement", "inventory", "the ledger"],
  marketing: ["the break-even point", "markup", "contribution margin", "the target market", "price elasticity", "the four Ps", "market share", "the positioning statement", "segmentation", "the SWOT analysis", "gross margin", "unit sales"],
  bis: ["the primary key", "the foreign key", "the SQL query", "the pivot table", "the VLOOKUP", "the relational table", "normalization", "the ER diagram", "the formula in cell B4", "the database"],
  stats: ["the standard deviation", "the z score", "the p value", "the confidence interval", "the margin of error", "the sample mean", "the null hypothesis", "the critical value", "the regression line", "the median"],
  english: ["my thesis", "the topic sentence", "the counterargument", "the works cited", "MLA format", "the rhetorical analysis", "the claim", "the evidence in paragraph two", "the conclusion"],
  entrepreneurship: ["the value proposition", "the business model canvas", "customer discovery", "the MVP", "burn rate", "the pitch deck", "unit economics", "the lean canvas"],
};
const Q = [
  (w) => `why do we use ${w} here`, (w) => `wait why is ${w} like that`, (w) => `how do you find ${w}`, (w) => `what's ${w} again`,
  (w) => `can you explain ${w} one more time`, (w) => `where does ${w} come from`, (w) => `so is ${w} the same as before`,
  (w) => `I don't get ${w}`, (w) => `why does ${w} go there`, (w) => `how did you get ${w}`, (w) => `what happens to ${w} in this step`,
  (w) => `is ${w} always calculated this way`,
];
for (const [subject, words] of Object.entries(SUBJECTS)) for (const w of words) for (const q of Q) add(q(w), "lesson", subject, "question");

// ---- controls and replies during a lesson ----
const CONTROLS = ["next", "go back", "repeat that", "say that again", "stop", "hold on", "wait", "keep going", "continue", "go on", "skip this one", "start over", "go back a step", "previous step", "do part B", "just part C", "no I said part C", "yes ready", "I'm ready", "let's move on", "what's next", "slow down", "talk faster", "explain that again", "do it", "show me the answer", "one more time", "back to the homework", "okay continue", "go on to the next part"];
for (const c of CONTROLS) add(c, "lesson", "any", "control");

// ---- the lesson's own numbers ----
for (const [n, u] of [["nine", "months"], ["three", "days"], ["twelve", "months"], ["five", "years"], ["eight", "years"], ["two", "units"]]) {
  add(`why is it only ${n} ${u}`, "lesson", "accounting", "number");
  add(`wait why ${n} ${u} and not more`, "lesson", "accounting", "number");
  add(`where did ${n} ${u} come from`, "lesson", "accounting", "number");
}
for (const x of ["1.96", "4,750", "54,000", "0.05", "65", "40 percent", "12%"]) {
  add(`where did ${x} come from`, "lesson", "any", "number");
  add(`why is it ${x}`, "lesson", "any", "number");
}

// ---- room talk: the same class words about everyday life (the reviews' hard cases and more like them) ----
const ROOM_HARD = [
  "why did the bank debit me twice", "where's my debit card", "what's my debit pin", "how do I pay with debit", "my credit card got declined",
  "how much did my car depreciate this year", "how fast does a new car depreciate", "how much interest accrued on my card this month",
  "what's the salvage value of my car", "what's the straight line distance to Dallas", "what's unearned income", "which journal entry did you post on insta",
  "how much are your expenses this month", "why are textbooks such an expense", "how much revenue did Taylor Swift make", "what's the markup on those shoes",
  "how much inventory does Target have", "what's your prepaid plan", "how is the equity in your house", "how do I break even on this bet",
  "how do you split expenses with roommates", "what's the margin on those shoes", "what percent off are those shoes", "how do you calculate your GPA",
  "why is it twenty dollars", "why are we leaving in two days", "why is the lease twelve months", "how was your two weeks in Mexico",
  "why does the refund take five days", "how is a coffee already six dollars", "why did it take three weeks to ship", "how is spring break only two weeks away",
  "there's no part C", "the homework has no part C", "wait there is no part B", "skip that one", "skip this song", "go back to the dorm", "next week works",
  "start the car", "hold on I'm on the phone", "keep going straight", "stop the car", "slow down you're driving too fast", "say that again I couldn't hear you mom",
  "what's the p value of that bet", "what's your median price", "what's the standard checkout time", "how did you add that song to the playlist",
  "why is the game at seven", "what time is it", "what do you want for dinner", "how was the game", "did you see that", "are you coming tonight",
  "can you pass me the charger", "I'm good thanks", "sounds good see you then", "yeah yeah I know", "what's next on Netflix", "let's move on to the next episode",
];
for (const r of ROOM_HARD) add(r, "room", "any", "hard");
const PEOPLE = ["my mom", "my roommate", "my sister", "the professor", "my boss", "Jake", "my girlfriend", "my dad", "the coach"];
const LIFE = [
  (p) => `why is ${p} calling`, (p) => `did ${p} text you`, (p) => `how is ${p} doing`, (p) => `what did ${p} say about the trip`,
  (p) => `${p} wants to get dinner`, (p) => `when is ${p} coming over`, (p) => `why is ${p} mad`, (p) => `can ${p} borrow the car`,
  (p) => `${p} said the rent is due`, (p) => `how much does ${p} pay for the phone`,
];
for (const p of PEOPLE) for (const f of LIFE) add(f(p), "room", "any", "life");
const STUFF = ["the game", "practice", "the party", "dinner", "the gym", "work", "the concert", "class tomorrow", "the flight", "the movie"];
const ABOUT = [
  (s) => `what time is ${s}`, (s) => `are you going to ${s}`, (s) => `how was ${s}`, (s) => `why is ${s} so expensive`, (s) => `where is ${s}`,
  (s) => `how much were tickets to ${s}`, (s) => `can we skip ${s}`, (s) => `I'll be back after ${s}`,
];
for (const s of STUFF) for (const f of ABOUT) add(f(s), "room", "any", "life");

// ---- more room talk: money, cars, phones and school logistics, in everyday words ----
const MONEY = ["my debit card", "the bank", "my credit card", "Venmo", "my paycheck", "the rent", "my phone bill", "my car payment", "the electric bill", "my student loan", "the parking ticket", "my tuition bill"];
const MONEY_F = [
  (m) => `why is ${m} so high this month`, (m) => `did you pay ${m}`, (m) => `I need to call ${m}`, (m) => `how much is ${m}`,
  (m) => `${m} charged me twice`, (m) => `where did I put ${m}`, (m) => `can you split ${m} with me`, (m) => `what's the balance on ${m}`,
  (m) => `why did ${m} go up`, (m) => `is ${m} due this week`,
];
for (const m of MONEY) for (const f of MONEY_F) add(f(m), "room", "any", "money");
const THINGS = ["my car", "my laptop", "this phone", "the TV", "my truck", "the couch", "my bike", "these shoes", "that jacket", "the PS5"];
const THINGS_F = [
  (t) => `how much is ${t} worth now`, (t) => `why is ${t} so slow`, (t) => `what's wrong with ${t}`, (t) => `how old is ${t}`,
  (t) => `should I sell ${t}`, (t) => `where did you buy ${t}`, (t) => `how much did ${t} cost`, (t) => `can I use ${t}`,
];
for (const t of THINGS) for (const f of THINGS_F) add(f(t), "room", "any", "things");
const ASIDE = ["hey", "yo", "dude", "bro", "babe", "mom", "okay so", "wait", "hold on", "honestly"];
const ASIDE_F = [
  (a) => `${a} are you hungry`, (a) => `${a} turn that down`, (a) => `${a} where are my keys`, (a) => `${a} did you feed the dog`,
  (a) => `${a} I'll call you back`, (a) => `${a} what are you watching`, (a) => `${a} can you get the door`, (a) => `${a} we're out of milk`,
  (a) => `${a} that's so funny`, (a) => `${a} are we still going out`,
];
for (const a of ASIDE) for (const f of ASIDE_F) add(f(a), "room", "any", "aside");

// ---- plans and people together ----
const PLAN_F = [(p, s) => `${p} is going to ${s}`, (p, s) => `is ${p} coming to ${s}`, (p, s) => `why did ${p} skip ${s}`, (p, s) => `how did ${p} like ${s}`];
for (const p of PEOPLE) for (const s2 of STUFF) for (const f of PLAN_F) add(f(p, s2), "room", "any", "plans");
// ---- a TV or a video in the background ----
const TV = ["and that's the final score tonight", "stay tuned after the break", "next up on the show", "previously on", "breaking news this hour",
  "the next episode starts in ten seconds", "skip intro", "are you still watching", "in today's video we're going to", "don't forget to like and subscribe",
  "the weather this weekend looks great", "back to you in the studio", "let's go to the replay", "that was a great question from the audience",
  "now let's take a look at the numbers for the quarter", "the company reported higher revenue this year", "stocks fell sharply today", "interest rates went up again"];
for (const t of TV) add(t, "room", "any", "tv");

// ---- the same lesson questions, said the ways students say them ----
const LEAD = ["wait", "so", "okay but", "hmm", "um", "hold on", "sorry"];
let k = 0;
for (const r of out.filter((x) => x.label === "lesson" && x.kind === "question")) {
  if (k++ % 3) continue; // (every third, so the set stays balanced)
  add(`${LEAD[k % LEAD.length]} ${r.text}`, "lesson", r.subject, "question");
}

// ---- de-duplicate, then write ----
const seen = new Set();
const rows = out.filter((r) => { const k = r.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
fs.writeFileSync(path.join(here, "lines.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
const n = (l) => rows.filter((r) => r.label === l).length;
console.log(`${rows.length} lines: ${n("lesson")} lesson, ${n("room")} room`);
