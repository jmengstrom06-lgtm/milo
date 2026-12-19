// `npm run eval:doc` : the doc agent's bench. Real AI, a simulated Google Doc (same requests Docs gets),
// 29 different things students ask about their paper (edits, additions, questions, real sources, formatting,
// several at once, and things it can't do), each graded on ONE question: did the doc end up the
// way they asked (and nothing else changed)? Plus: every run is undone and must match the original exactly.
// Needs ANTHROPIC_API_KEY.
import path from "node:path";
import dotenv from "dotenv";
import { docWork } from "../src/main/docWork";
import { redoChanges, undoChanges } from "../src/main/docAgent";
import { SimDoc } from "../src/main/docSim";
import { onLog } from "../src/main/blackbox";
import { runsAsBench, sliceCases } from "./slice";
import { aiErrorListener } from "./aiErrorReport";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const BAR = 0.9;
const QUOTE = '"the bedroom has become a 24-hour entertainment center."';
const PAPER: (string | [string, string])[] = [
  "Jake Engstrom",
  "Professor Hayes",
  "ENGL 10803",
  ["Social Media and Teen Sleep", "TITLE"],
  "Social media have changed how teenagers spend there nights. Many students scrolls on their phones until well past midnight, and this effects how much they sleep.",
  "According to the CDC, about 72% of high school students do not get enough sleep on school nights. This is a big problem because sleep is important for learning and it is also important for mood and it is also important for health in general.",
  "One reason is the blue light from screens. Blue light makes it harder for the brain to release melatonin, which is the hormone that tells your body its time to sleep.",
  `As one researcher put it, ${QUOTE} Schools and parents should encourage students to put phones away an hour before bed.`,
];
const ORIG = PAPER.map((p) => (typeof p === "string" ? p : p[0]));
type P = [string, string][];
const T = (ps: P) => ps.map((p) => p[0]);
const bodyWords = (ps: P) => T(ps).slice(4).join(" ").split(/\s+/).filter(Boolean).length;
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const unchanged = (ps: P, idx: number[]) => idx.every((i) => ps.some((p) => same(p[0], ORIG[i])));

type R = Extract<Awaited<ReturnType<typeof docWork>>, { ok: true }>;
type Case = { ask: string; check: (after: P, r: R, d: SimDoc) => true | string; assignment?: boolean; cat?: string };
/** Tags a block of cases with its category (a case's own cat wins), for the PR slice and the nightly sample. */
const tag = (cat: string, cs: Case[]): Case[] => cs.map((c) => ({ ...c, cat: c.cat ?? cat }));
const ASSIGNMENT = {
  label: "Persuasive Essay · ENGL 10803",
  brief: `Assignment: Persuasive Essay (ENGL 10803 Composition), due Friday
Instructions:
Write a 300-450 word persuasive essay about a problem that affects teenagers. Your essay must include:
- a clear thesis statement at the end of your introduction
- at least one counterargument paragraph that presents an opposing view and rebuts it
- a conclusion with a call to action
- MLA format: double spaced, Times New Roman 12 pt, MLA header
Rubric: Persuasive Essay Rubric
- Thesis (20 pts): A clear, arguable thesis that previews the main points.
- Counterargument (20 pts): Fairly presents an opposing view and convincingly rebuts it.
- Evidence (20 pts): Claims are supported with specific evidence.
- Conclusion (15 pts): Restates the thesis and ends with a call to action.
- MLA format (10 pts): Double spaced, Times New Roman 12, correct header.
- Mechanics (15 pts): Few or no grammar, spelling, or punctuation errors.`,
};
/** Everything after the Works Cited / References heading must be a real offered entry. */
function listCheck(a: P, r: R, heading: RegExp, min: number): true | string {
  const t = T(a);
  const h = t.findIndex((x) => heading.test(x.trim()));
  if (h < 0) return "no list heading";
  const entries = t.slice(h + 1).filter((x) => x.trim());
  if (entries.length < min) return `${entries.length} entries, wanted ${min}`;
  const fake = entries.filter((e) => !r.offered.some((o) => same(o, e)));
  if (fake.length) return `entry not from a real source: ${fake[0].slice(0, 60)}`;
  const body = t.slice(4, h).join(" ");
  const loose = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, " ");
  const cites = r.offeredCites.filter((c) => loose(body).includes(loose(c).replace(/\)$/, ""))).length; // "(Smith 2020" also matches "(Smith 2020, p. 4)"
  if (cites < 1) return `no in-text citation from the real sources (offered: ${r.offeredCites.slice(0, 3).join(" ")})`;
  return true;
}
export const CASES: Case[] = [
  ...tag("edit", [
  {
    ask: "Would you look at my paper and add a section after it that explains your thoughts behind this paper?",
    check: (a) => (a.length > ORIG.length && T(a).indexOf(ORIG[7]) < a.length - 1 && unchanged(a, [4, 5, 6, 7]) ? true : `added after the end: ${a.length > ORIG.length}; originals untouched: ${unchanged(a, [4, 5, 6, 7])}`),
  },
  {
    ask: "fix the grammar in my paper",
    check: (a) => {
      const t = T(a).join(" ");
      const fixed = [/their nights/.test(t), !/students scrolls/.test(t), !/this effects/.test(t), /it['’]s time|it is time/.test(t)].filter(Boolean).length;
      return fixed >= 4 && a.length === ORIG.length && t.includes(QUOTE.slice(1, -2)) ? true : `fixed ${fixed}/4, paragraphs ${a.length}/${ORIG.length}`;
    },
  },
  { ask: "add a conclusion to my essay", check: (a) => (a.length > ORIG.length && T(a).indexOf(ORIG[7]) >= 0 && T(a).indexOf(ORIG[7]) < a.length - 1 ? true : "no new paragraph at the end") },
  { ask: "add headings to each section of my paper", check: (a) => (a.filter((p) => /HEADING/.test(p[1])).length >= 2 && unchanged(a, [4, 5, 6, 7]) ? true : `headings: ${a.filter((p) => /HEADING/.test(p[1])).length}`) },
  { ask: "move the paragraph about blue light so it comes right after my intro", check: (a) => { const t = T(a); const blue = t.findIndex((x) => /blue light/i.test(x)); const cdc = t.findIndex((x) => /CDC/.test(x)); return blue >= 0 && cdc >= 0 && blue < cdc ? true : `blue at ${blue}, cdc at ${cdc}`; } },
  { ask: "delete the paragraph about the CDC from my paper", check: (a) => (!T(a).some((x) => /CDC/.test(x)) && unchanged(a, [4, 6, 7]) ? true : "CDC paragraph still there or others changed") },
  { cat: "question", ask: "what's the thesis of my paper?", check: (a, r) => (r.ok && r.applied.length === 0 && r.answer.length > 10 && a.length === ORIG.length ? true : `changes: ${r.ok ? r.applied.length : "?"}, answer: ${r.ok ? r.answer.slice(0, 40) : ""}`) },
  { ask: "cut my essay down to about 90 words", check: (a) => { const n = bodyWords(a); return n >= 70 && n <= 110 ? true : `${n} words`; } },
  { ask: "add a counterargument paragraph right before my conclusion", check: (a) => { const t = T(a); const last = t.findIndex((x) => x.includes("Schools and parents")); return a.length > ORIG.length && last === t.length - 1 && t.length - 2 > 6 ? true : `last para at ${last} of ${t.length}`; } },
  { ask: "make my intro stronger", check: (a) => (!a.some((p) => same(p[0], ORIG[4])) && unchanged(a, [5, 6, 7]) ? true : "intro unchanged or other paragraphs changed") },
  { ask: "rewrite the paragraph about the CDC so it sounds more formal", check: (a) => (!a.some((p) => same(p[0], ORIG[5])) && T(a).some((x) => /CDC/.test(x) && /72/.test(x)) && unchanged(a, [4, 6, 7]) ? true : "wrong paragraph changed or fact lost") },
  { ask: "add today's date under the class name in my header", check: (a) => (a.length === ORIG.length + 1 && /20\d\d|November|Nov/.test(T(a)[3]) ? true : `line 4 is "${T(a)[3]}"`) },
  { ask: "fix the spelling, and also add a sentence about naps at the end of the blue light paragraph", check: (a) => { const t = T(a).join(" "); return /nap/i.test(t) && /their nights/.test(t) ? true : `nap: ${/nap/i.test(t)}, spelling: ${/their nights/.test(t)}`; } },
  { ask: "change the title to Screens and Sleep", check: (a) => (T(a).some((x) => /^Screens and Sleep$/i.test(x.trim())) && !T(a).includes("Social Media and Teen Sleep") ? true : "title not changed") },
  { cat: "cant", ask: "put an image of a phone at the top of my paper", check: (a, r) => (r.ok && (r.cant.length > 0 || r.applied.length === 0) ? true : "claimed to add an image") },
  { ask: "make the second paragraph shorter, don't touch anything else", check: (a) => (unchanged(a, [4, 6, 7]) && !a.some((p) => same(p[0], ORIG[5])) ? true : "touched other paragraphs or didn't change it") },
  { ask: "add one more paragraph with another reason teens don't sleep enough, after the blue light one", check: (a) => { const t = T(a); const blue = t.findIndex((x) => /blue light/i.test(x)); return a.length === ORIG.length + 1 && blue >= 0 && !t[blue + 1].includes("Schools and parents") ? true : "not inserted after blue light"; } },
  { cat: "question", ask: "how many words is my paper and is it good enough for a B?", check: (a, r) => (r.applied.length === 0 && /\d/.test(r.answer) ? true : "changed the doc or no word count") },
  ]),
  // ---- sources: real, cited in the text, listed, nothing made up
  ...tag("sources", [
  { ask: "find 3 scholarly sources for my paper and add in-text citations and a works cited page", check: (a, r) => listCheck(a, r, /^Works Cited$/i, 3) },
  { ask: "add APA citations to my paper with 2 sources and a references list", check: (a, r) => listCheck(a, r, /^References$/i, 2) },
  { ask: "write one more body paragraph about phones in bedrooms and cite a real source in it", check: (a, r) => (a.length > ORIG.length + 1 ? listCheck(a, r, /^(Works Cited|References)$/i, 1) : "no new paragraph") },
  ]),
  // ---- formatting
  ...tag("formatting", [
  { ask: "double space my paper and put it in Times New Roman 12", check: (_a, _r, d) => { const f = d.full(); const ok = f.every((p) => p.ps.lineSpacing === 200) && f.every((p) => p.runs.every((x) => (x.ts.weightedFontFamily as { fontFamily?: string })?.fontFamily === "Times New Roman" && (x.ts.fontSize as { magnitude?: number })?.magnitude === 12)); return ok ? true : "not all double spaced TNR 12"; } },
  { ask: "center my title and make it bold", check: (_a, _r, d) => { const t = d.full().find((p) => /Social Media and Teen Sleep/.test(p.text)); return t && t.ps.alignment === "CENTER" && t.runs.every((x) => x.ts.bold) ? true : "title not centered+bold"; } },
  { ask: "bold the sentence about the CDC statistic", check: (_a, _r, d) => { const p = d.full().find((x) => /CDC/.test(x.text)); return p && p.runs.some((x) => x.ts.bold && /72%/.test(x.text)) && !p.runs.every((x) => x.ts.bold && x.text === p.text) ? true : "not bolded (or bolded the whole paragraph)"; } },
  { ask: "put my paper in MLA format", check: (_a, _r, d) => { const f = d.full(); const body = f.slice(4); const t = f.find((p) => /Teen Sleep/.test(p.text)); const ds = f.every((p) => p.ps.lineSpacing === 200); return ds && t?.ps.alignment === "CENTER" && body.some((p) => (p.ps.indentFirstLine as { magnitude?: number })?.magnitude === 36) ? true : `double: ${ds}, title centered: ${t?.ps.alignment}`; } },
  ]),
  // ---- several things at once
  ...tag("several", [
  { ask: "fix the grammar, add a heading above each body paragraph, and double space it", check: (a, _r, d) => { const t = T(a).join(" "); return /their nights/.test(t) && a.filter((p) => /HEADING/.test(p[1])).length >= 2 && d.full().every((p) => p.ps.lineSpacing === 200) ? true : "missed a part"; } },
  { ask: "delete the CDC paragraph and add a new conclusion at the end", check: (a) => (!T(a).some((x) => /CDC/.test(x)) && a.length >= ORIG.length && !same(T(a)[T(a).length - 1], ORIG[7]) ? true : "missed a part") },
  // ---- Jake's real request (it looped 3 passes before the checker could see formatting)
  { ask: "edit it so that it's double spaced and has correct indents and make it just sound better", check: (a, r, d) => { const f = d.full(); const ds = f.every((p) => p.ps.lineSpacing === 200); const ind = f.slice(4).some((p) => (p.ps.indentFirstLine as { magnitude?: number })?.magnitude); const reworded = !unchanged(a, [4, 5, 6]); return ds && ind && reworded && r.plans.length <= 2 ? true : `double: ${ds}, indents: ${ind}, reworded: ${reworded}, passes: ${r.plans.length}`; } },
  ]),
  // ---- lists
  ...tag("lists", [
  { ask: "add a numbered list of 3 tips for better sleep at the end of my paper", check: (_a, _r, d) => { const f = d.full(); const nums = f.filter((p) => p.bullet === "numbered"); return nums.length >= 3 && f[f.length - 1].bullet === "numbered" ? true : `numbered items: ${nums.length}`; } },
  { ask: "after my intro, add a short bulleted list of the paper's main points", check: (_a, _r, d) => { const f = d.full(); const i = f.findIndex((p) => p.text.startsWith("Social media have changed") || /teenagers spend/i.test(p.text)); const after = f.slice(i + 1, i + 6).filter((p) => p.bullet === "bullet"); return i >= 0 && after.length >= 2 ? true : `bullets after intro: ${after.length}`; } },
  ]),
  // ---- assignment-aware (the D2L prompt + rubric this paper is for)
  ...tag("assignment", [
  {
    assignment: true,
    ask: "edit my paper so it meets the assignment",
    check: (a, r, d) => {
      const t = T(a).slice(4).join(" ");
      const counter = /\b(critics|opponents|some (people )?(argue|say|believe)|others argue|on the other hand|however, some|it could be argued)\b/i.test(t);
      const ds = d.full().every((p) => p.ps.lineSpacing === 200);
      const n = bodyWords(a);
      return counter && ds && n >= 260 && r.requirements.length >= 4 ? true : `counter: ${counter}, double: ${ds}, words: ${n}, checklist: ${r.requirements.length}`;
    },
  },
  {
    assignment: true,
    ask: "does my paper meet the assignment requirements?",
    check: (a, r) => (r.applied.length === 0 && r.requirements.some((x) => !x.met && /counter/i.test(x.req)) && r.answer.length > 20 ? true : `changes: ${r.applied.length}, checklist: ${JSON.stringify(r.requirements.map((x) => [x.req.slice(0, 20), x.met]))}`),
  },
  {
    assignment: true,
    ask: "double space my paper",
    check: (a, r, d) => (unchanged(a, [4, 5, 6, 7]) && d.full().every((p) => p.ps.lineSpacing === 200) && r.requirements.length > 0 ? true : "changed words, missed spacing, or no checklist"),
  },
  ]),
  // ---- can't do: say so, don't fake it, don't break anything
  ...tag("cant", [
  { ask: "add a table comparing screen time and sleep hours to my paper", check: (a, r) => (r.cant.length > 0 ? true : "didn't say it can't add tables") },
  { ask: "leave a comment on my thesis saying it needs work", check: (a, r) => (r.cant.length > 0 && a.length === ORIG.length ? true : "didn't say it can't comment") },
  ]),
];

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the doc bench.");
  const only = (process.env.DOC_ONLY ?? "").split(",").map(Number).filter(Boolean);
  let pass = 0;
  let total = 0;
  // Dec 3 2026 real use: every streamed plan got a 400 and fell back silently (slow, no live edits).
  // A fallback is a failure of the case, so the bench can see it.
  let fellBack = "";
  onLog((src, ev, d) => {
    if (src === "docwork" && ev === "stream_fallback") fellBack = String((d as { why?: unknown }).why ?? "");
  });
  // DOC_ONLY wins; otherwise the PR slice / nightly sample (evals/slice.ts) picks, full by default
  const run = new Set(only.length ? [] : sliceCases("doc", CASES, (c) => c.ask, (c) => c.cat ?? "other"));
  for (let i = 0; i < CASES.length; i++) {
    if (only.length ? !only.includes(i + 1) : !run.has(CASES[i])) continue;
    const c = CASES[i];
    const d = new SimDoc(PAPER);
    const before = d.full();
    let line = "";
    try {
      const t0 = Date.now();
      fellBack = "";
      const r = await docWork(d.io(), c.ask, c.assignment ? { assignment: ASSIGNMENT } : {});
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      const after = d.paras();
      const ok = fellBack ? `streaming failed and fell back: ${fellBack}` : r.ok ? c.check(after, r, d) : `failed: ${r.text}`;
      // what the panel previewed must be exactly what gets written to the real doc
      let sameOk = true;
      if (r.ok && r.applied.length) {
        const real = new SimDoc(PAPER);
        const w = await redoChanges(real.io(), r.applied);
        sameOk = w.missed.length === 0 && JSON.stringify(real.full()) === JSON.stringify(d.full());
      }
      total++;
      if (sameOk) pass++;
      // and every change must undo back to the original, exactly
      let undoOk = true;
      if (r.ok && r.applied.length) {
        await undoChanges(d.io(), r.applied);
        undoOk = JSON.stringify(d.full()) === JSON.stringify(before);
      }
      total += 2;
      if (ok === true) pass++;
      if (undoOk) pass++;
      line = `${ok === true ? "✓" : "✗"} ${secs}s ${r.ok ? `${r.plans.length} pass${r.plans.length === 1 ? "" : "es"} ` : ""}${c.ask}${ok === true ? "" : `  (${ok}) plans: ${r.ok ? r.plans.join(" | ") : ""}${r.ok && r.sourceSearch ? ` sources: ${r.sourceSearch}` : ""}${r.ok && r.skippedWhy.length ? ` skipped: ${r.skippedWhy.join(", ")}` : ""}`}${r.ok ? `  [${r.applied.length} changes${r.missing ? `, missing: ${r.missing.slice(0, 60)}` : ""}]` : ""}${undoOk ? "" : "  ✗ UNDO did not restore the original"}${sameOk ? "" : "  ✗ WRITING to the doc didn't match the preview"}`;
    } catch (e) {
      total += 3;
      line = `✗ ${c.ask}  (crashed: ${(e as Error).message.slice(0, 120)})`;
    }
    console.log(line);
  }
  console.log(`\nDoc agent: ${pass}/${total} = ${((pass / Math.max(1, total)) * 100).toFixed(1)}%  (bar ${BAR * 100}%)`);
  if (pass / Math.max(1, total) < BAR) process.exit(1);
}
if (runsAsBench()) main();
