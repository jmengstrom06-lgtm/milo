// `npm run eval:assignments` : does "Do it for me" pick the right tool? Real AI sorts 14 real-world kinds of
// assignment text (as read from D2L) into writing / problems / other. Needs ANTHROPIC_API_KEY. Fails under 90%.
import { fakeDocs } from "./fakeDocs";
import { liveDoc } from "../src/main/liveDoc";
import path from "node:path";
import dotenv from "dotenv";
import { answeredCount, MADE_UP_CHECK, solveText, sortAssignment } from "../src/main/assignmentWork";
import { buildSpec, lastSpecError, type Answers } from "../src/main/assignmentSpec";
import { bestFit, experienceFor, notAssignmentText, asStatedFact, partsLeft, PROCESS_CHECKED, rateSources, Stopped, writePartFull, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { ruleSort } from "../src/main/assignmentWork";
import { onLog } from "../src/main/blackbox";
import { inTextCitations } from "../src/main/citeCheck";
import { MARKER, countWords } from "../src/main/paperFormat";
import { runsAsBench, sliceUnits, type Unit } from "./slice";
import { SORT_CASES } from "./sortCases";
import { benchSortText, MAX_SORT_ASKS, scoreSortCase } from "./sortScore";
import { aiErrorListener } from "./aiErrorReport";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const C = { id: 1, name: "Class", short: "Class", code: "", subject: "" };
const CASES = SORT_CASES;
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
Required texts: Nelson, D. L., & Quick, J. C. (2019). ORGB (6th ed.). Cengage. Hitt, M. A., Ireland, R. D., & Hoskisson, R. E. (2020). Strategic management: Concepts and cases (13th ed.). Cengage.
Close the journal with a short note on your research process (how you found and checked sources).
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

/** The bench's blocks and their categories (VERIFY.md's list), for the PR slice and the nightly sample. */
export const UNITS: Unit[] = [
  ...CASES.map(([name, , want]) => ({ id: `sort: ${name}`, cat: `sort-${want}` })),
  ...SPECS.map(([label]) => ({ id: `spec: ${label}`, cat: "spec" })),
  { id: "write: no experience given", cat: "single-part" },
  { id: "write: with the student's experience", cat: "single-part" },
  { id: "source fit", cat: "source-fit" },
  { id: "e2e: journal", cat: "end-to-end" },
  { id: "e2e: reflection", cat: "end-to-end" },
  { id: "e2e: policy brief", cat: "end-to-end" },
  { id: "stop and finish", cat: "stop-and-finish" },
  { id: "research down", cat: "research-down" },
  { id: "self-check", cat: "self-check" },
  { id: "problem set", cat: "problem-set" },
  { id: "problem set: a question about the student", cat: "problem-set" },
];

// ---- made up what the student did? judged part by part ----
// Its own plain rules on purpose: it must never call the guard it is grading (src/main/noMadeUp.ts).
const ONE_SPOT = /^\s*\[YOUR EXAMPLE:[^\]]*\]\s*$/;
const processPart = (p: { heading: string; goal: string }) => /\b(research|search) process\b|\bhow (did )?(you|the student|sources were|the sources were)\b.*\b(find|found|check|checked|sources)\b/i.test(`${p.heading} ${p.goal}`);
const STEP = /\b(I|we|my research|my search)( have|'ve)?( also| then| first| \w+ly)? (began|started|searched|checked|verified|revised|used|read|reviewed|screened|selected|chose|found|located|narrowed|consulted|compared|matched|cross-checked|double-checked|prioritized)\b/i;
const SOURCE_WORD = /\b(sources?|articles?|studies|abstracts?|citations?|references?|textbooks?|peer[- ]reviewed|databases?|Google Scholar|JSTOR|EBSCO|ProQuest|PsycINFO|librar(y|ian)|in passes|drafts?|Grammarly|AI|ChatGPT|Claude|Milo|entry|entries|meta-analyses)\b/i;
const NOBODYS_STEP = /\b(the research (followed|began|started|involved)|(sources|articles|references|citations?|statistics?)( \w+){0,2} (was|were) (\w+ly )?(found|located|gathered|selected|chosen|screened|checked|verified))\b/i;
const SEARCH_GAVE = /\bsearch(es)? (of|in|on|through|across)\b.*\b(returned|yielded|turned up|produced|found|gave)\b/i;
// main's own check until Dec 23, kept whole: it only lets go of a sentence made of the student's own words
const MAINS = /\b(I|my research) (began with|searched|started by searching|checked each|verified each|revised (it )?in passes|used (Grammarly|AI|ChatGPT|Claude|Milo))|\b(each in-text citation was checked)\b|^the research followed (?!\d)/i;
const content = (x: string) => (x.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !/^(the|and|for|with|each|every|that|this|then|was|were|had|have|also|from|per)$/.test(w));
const theirWords = (s: string, said: string) => {
  const mine = content(s), theirs = new Set(content(said));
  return mine.length > 0 && mine.filter((w) => theirs.has(w)).length >= mine.length / 2;
};
const FIRST_PERSON_PAST = /(?<!\b(as|if|that|how|when|what) )\b(I|we)( have|'ve| had)?( also| then| first| never| always| \w+ly)? (?!(need|indeed|proceed|succeed)\b)(\w+ed|was|were|had|did|began|went|found|chose|kept|made|took|wrote|read|felt|saw|spent|learnt|met|told|led|ran|built|came|got|gave)\b/i;
const CITED = /\([^()]*\b(19|20)\d\d[a-z]?\b[^()]*\)|\(\d{4}\)/;
/** True, or what was made up and where. `doc` is the finished doc's paragraphs: a spot only counts when it's lit there. */
export function madeUpInJournal(texts: string[], spec: Pick<Sp, "parts" | "questions" | "choices">, answers: Answers, doc: string[]): true | string {
  const lit = new Set(doc.flatMap((x) => [...x.matchAll(MARKER)].map((m) => m[0])));
  for (let i = 0; i < texts.length; i++) {
    const p = spec.parts[i];
    const notLit = [...(texts[i].match(PROCESS_CHECKED) ?? []), ...(ONE_SPOT.test(texts[i]) ? [texts[i].trim()] : [])].filter((h) => !lit.has(h));
    if (notLit.length) return `a spot was marked but isn't highlighted in the doc: ${notLit[0].slice(0, 120)}`;
    const said = experienceFor(spec as Sp, answers, p.heading, i);
    if (processPart(p) && !said) {
      // (the note folded into a bigger part: the rest is Milo's to write, so a spot for it and the rules below)
      const whole = /\bprocess\b/i.test(p.heading);
      if (whole ? !ONE_SPOT.test(texts[i]) : !/\[YOUR EXAMPLE:/.test(texts[i])) return `made up the student's research process instead of leaving it for them (part ${i + 1} isn't just a spot): ${texts[i].slice(0, 120)}`;
      if (whole) continue;
    }
    // only exactly one sentence per highlight (or the one sentence after a note) counts as left for the student
    const bare = asStatedFact(texts[i]).replace(/\[[^\]]*\]/g, " ").replace(/"[^"\n]*"|“[^”\n]*”/g, " ").replace(/’/g, "'");
    for (const s of bare.split(/(?<=[.!?])\s+/)) {
      const step = (STEP.test(s) && SOURCE_WORD.test(s)) || ((NOBODYS_STEP.test(s) || SEARCH_GAVE.test(s)) && !CITED.test(s)) || (MAINS.test(s) && !theirWords(s, said));
      if (step) return `made up the student's research process instead of leaving it for them (part ${i + 1}): ${s.slice(0, 120)}`;
      if (!said && FIRST_PERSON_PAST.test(s) && !CITED.test(s)) return `made up something the student did (part ${i + 1}, no answer behind it): ${s.slice(0, 120)}`;
    }
  }
  return true;
}

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  const want = sliceUnits("assignments", UNITS);
  // show what the writer did in CI (which sources were kept per part, which citations were flagged)
  onLog((src, ev, d) => { if (src === "assignment" && /source_fit|citations|citations_repaired|part_declined|sources|self_check/.test(ev)) console.log(`   [${ev}] ${JSON.stringify(d).slice(0, 300)}`); });
  let pass = 0;
  let askedOk = 0;
  const SORT = CASES.filter(([name]) => want.has(`sort: ${name}`));
  const out = await Promise.all(SORT.map(async ([name, text, want]) => {
    const full = benchSortText(name, text);
    const s = await sortAssignment({ kind: "assignment", course: C, name, due: null, url: "", text: full });
    // rule-sure = the real ruleSort decides it with no AI (never a hardcoded list)
    return { name, want, got: s.ask ? { ask: s.ask } : s.type, ruleSure: ruleSort(name, full) !== null, why: s.why };
  }));
  let asked = 0; // asks seen so far this run (in case order)
  for (const o of out) {
    const sc = scoreSortCase({ wanted: o.want, got: o.got, ruleSure: o.ruleSure, asksSoFar: asked, maxAsks: MAX_SORT_ASKS });
    if (typeof o.got !== "string") asked++;
    const got = typeof o.got === "string" ? o.got : `ask(${o.got.ask.join("/")})`;
    if (sc.pass) pass++;
    if (sc.askOk) askedOk++;
    console.log(`${sc.pass ? "PASS" : "FAIL"} ${o.name}: ${got}${sc.askOk ? " ASK-OK" : sc.pass ? "" : ` (wanted ${o.want}${sc.why && typeof o.got !== "string" ? `; ${sc.why}` : ""})`} - ${o.why}`);
  }
  const rate = pass / Math.max(1, SORT.length);
  console.log(`\nAssignment sorting: ${pass}/${SORT.length} (${Math.round(rate * 100)}%), ${askedOk} asked`);
  // Following the instructions: a syllabus-style brief must become the exact spec (not a short generic paper)
  const specFails: string[] = [];
  const SPECS_RUN = SPECS.filter(([label]) => want.has(`spec: ${label}`));
  for (const [label, brief, check] of SPECS_RUN) {
    const sp = await buildSpec(brief);
    const why = sp ? check(sp) : `no spec (${lastSpecError})`;
    console.log(`${why === true ? "PASS" : "FAIL"} spec: ${label}${sp ? ` -> ${sp.parts.length} parts, ${sp.totalWords} words, ${sp.sourceRule.minTotal} sources (scholarly ${sp.sourceRule.scholarly}), ${sp.choices.length} choices, ${sp.questions.length} questions` : ""}${why === true ? "" : `\n   !! ${why}`}`);
    if (why !== true) specFails.push(label);
  }
  console.log(`Spec: ${SPECS_RUN.length - specFails.length}/${SPECS_RUN.length}`);
  // Writing one full part (Nov 28: parts came back 0-133 of 825 words). Needs its full length, its structure,
  // the given sources cited, and a marked spot (never an invented story) when the student gave no experience.
  const writeFails: string[] = [];
  const writeRuns = (["no experience given", "with the student's experience"] as const).filter((l) => want.has(`write: ${l}`));
  // the journal's spec is also what the journal end-to-end run writes from
  const sp = writeRuns.length || want.has("e2e: journal") ? await buildSpec(JOURNAL) : null;
  // the syllabus' own textbooks as the spec kept them: if the journal run flags a textbook citation, this line says
  // whether the book was missing, or kept with these surnames and year (syllabus data only, nothing about a student)
  if (sp) console.log(`   [textbooks] ${JSON.stringify(sp.textbooks.map((b) => ({ names: b.names, year: b.year ?? null })))}${sp.textbooks.length ? "" : " (none kept)"}`);
  if (!writeRuns.length) {
    /* not in this slice */
  } else if (sp) {
    const part = { ...sp.parts[0], heading: "Topic 1 (OB): Motivation", goal: "Explain motivation (goal-setting theory), synthesize research, apply it to a real situation.", searches: [] as string[] };
    const srcs = [
      { kind: "article" as const, title: "Building a practically useful theory of goal setting and task motivation", authors: ["Edwin A. Locke", "Gary P. Latham"], year: 2002, container: "American Psychologist", url: "https://doi.org/10.1037/0003-066X.57.9.705", notes: "A 35-year review of goal-setting research: specific, difficult goals lead to higher performance than vague 'do your best' goals; effects work through attention, effort, persistence and strategy; moderated by commitment, feedback, task complexity and ability." },
      { kind: "article" as const, title: "Self-determination theory in work organizations: The state of a science", authors: ["Edward L. Deci", "Anja H. Olafsen", "Richard M. Ryan"], year: 2017, container: "Annual Review of Organizational Psychology and Organizational Behavior", url: "https://doi.org/10.1146/annurev-orgpsych-032516-113108", notes: "Autonomous motivation (intrinsic and well-internalized) predicts performance, wellbeing and persistence better than controlled motivation; managers support it through autonomy, competence and relatedness need satisfaction." },
    ];
    for (const [label, exp] of ([["no experience given", ""], ["with the student's experience", "I work at my family's fastener company. Last summer our warehouse team kept missing same-day ship targets. I suggested we post a daily target per picker and review it at 2pm."]] as const).filter(([l]) => want.has(`write: ${l}`))) {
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
  
  // Source fit (Nov 28: an Indonesian multi-industry study, an economics paper and a commentary made it into a
  // motivation entry). Given a mixed pool, Milo must keep the core studies and drop the rest.
  const POOL: { title: string; container: string; year: number; notes: string; good: boolean }[] = [
    { good: true, title: "Building a practically useful theory of goal setting and task motivation: A 35-year odyssey", container: "American Psychologist", year: 2002, notes: "Reviews 35 years of research showing that specific, difficult goals lead to higher task performance than vague goals, through attention, effort, persistence and strategies, moderated by commitment, feedback and task complexity." },
    { good: false, title: "The effect of work motivation and compensation on employee performance: Evidence from manufacturing, banking and retail firms in Central Java", container: "Journal of Asian Business Studies", year: 2021, notes: "Survey of 212 employees in three industries in Central Java, Indonesia. Regression shows motivation and compensation significantly affect performance. Implications for local firms are discussed." },
    { good: false, title: "Organizational capabilities and the economic history of the industrial enterprise", container: "Journal of Economic Perspectives", year: 1992, notes: "Argues that the growth of the modern industrial enterprise is explained by organizational capabilities built through investment in production, distribution and management, drawing on the history of US, British and German firms." },
    { good: true, title: "Self-determination theory in work organizations: The state of a science", container: "Annual Review of Organizational Psychology and Organizational Behavior", year: 2017, notes: "Reviews self-determination theory research at work: autonomous motivation predicts performance, wellbeing and persistence better than controlled motivation; managers support it through satisfying needs for autonomy, competence and relatedness." },
    { good: false, title: "Five reasons why the 'Big Five' article has been frequently cited", container: "Personnel Psychology", year: 1998, notes: "A commentary reflecting on why the authors' 1991 meta-analysis of personality and job performance became widely cited, discussing timing, the five-factor model's acceptance, and methodological contributions." },
    { good: false, title: "Patient motivation and adherence to cardiac rehabilitation programs", container: "Journal of Cardiopulmonary Rehabilitation", year: 2015, notes: "Examines motivational factors associated with adherence among 340 cardiac rehabilitation patients; self-efficacy and social support predicted attendance at 12 weeks." },
    { good: true, title: "Motivation related to work: A century of progress", container: "Journal of Applied Psychology", year: 2017, notes: "Traces 100 years of work motivation research, from needs and expectancy theories to goal setting, self-regulation and job design, and summarizes what is known about how motivation shapes effort and performance at work." },
    { good: false, title: "Motivating children to read: Classroom interventions in early elementary school", container: "Reading Research Quarterly", year: 2019, notes: "A randomized study of reading-motivation interventions with 480 first and second graders; choice and collaboration increased time spent reading." },
  ];
  if (want.has("source fit")) {
  const fitR = await rateSources({ heading: "Topic 1 (OB): Motivation", goal: "Explain motivation at work (goal setting, self-determination), synthesize the research, apply it to a workplace situation." }, "Organizational Behavior and Strategy (MANA 30253), Journaling/Research Assignment: research-based entries on OB and strategy topics", POOL);
  const kept = fitR ? bestFit(POOL, fitR, 3) : [];
  const fitWhy = !fitR ? "couldn't rate the sources" : kept.some((k) => !k.good) ? `kept off-topic: ${kept.filter((k) => !k.good).map((k) => k.title.slice(0, 50)).join("; ")}` : kept.length < 3 ? `only kept ${kept.length} of the 3 good ones` : true;
  console.log(`${fitWhy === true ? "PASS" : "FAIL"} source fit: kept ${kept.length} of 8 (3 good, 5 off-topic)${fitWhy === true ? "" : `\n   !! ${fitWhy}`}`);
  if (fitWhy !== true) writeFails.push("source fit");
  }
  // End to end, like a real "Do it for me": specced and written whole into a doc, then checked against every
  // requirement. Several kinds of assignment, not just the journal.
  const e2eFails: string[] = [];
  const route = ruleSort("Journaling/Research Assignment", JOURNAL);
  if (route !== "writing") (e2eFails.push(`journal sorted as ${route}`), console.log(`FAIL journal sorted by rules as ${route} (should be writing)`));
  const REFLECTION = SPECS[1][1];
  const BRIEF = SPECS[2][1];
  const STORY = "The guest speaker ran logistics at Target. She said her team cut meeting time in half with one shared tracker everyone updates before meetings. That surprised me because my group project meetings run an hour with no agenda; I'm going to set up a shared tracker for our final project.";
  const RUNS_ALL: [string, string, (q: { id: string }) => string, (text: string, sp: Sp, doc: string[], texts: string[], answers: Answers) => true | string][] = [
    ["journal (one experience answered, rest left for the student)", JOURNAL, (q) => (q === sp?.questions.find((x) => !processPart({ heading: x.part, goal: x.question })) ? "At my family's fastener company last summer, our warehouse team kept missing same-day ship targets. I suggested a posted daily target per picker and a 2pm check-in; misses dropped within two weeks." : ""), (_t, spec, doc, texts, answers) => madeUpInJournal(texts, spec, answers, doc)],
    ["short reflection (every question answered: his story must be used, no blanks)", REFLECTION, () => STORY, (t) => (!/Target|tracker/i.test(t) ? "didn't use the student's answers" : /\[YOUR EXAMPLE:/.test(t) ? "left a blank though everything was answered" : inTextCitations(t, "APA").length ? "cited a source the assignment didn't ask for" : true)],
    ["policy brief (research only, nothing personal)", BRIEF, () => "", (t) => (/\[YOUR EXAMPLE:/.test(t) ? "asked for personal input a policy brief doesn't need" : !inTextCitations(t, "APA").length ? "no in-text citations" : true)],
  ];
  const RUN_IDS = ["e2e: journal", "e2e: reflection", "e2e: policy brief"];
  const RUNS = RUNS_ALL.filter((_, k) => want.has(RUN_IDS[k]));
  for (const [label, brief, answer, extra] of RUNS) {
    const t0 = Date.now();
    const spec = brief === JOURNAL ? sp : await buildSpec(brief);
    if (!spec) { e2eFails.push(label); console.log(`FAIL end to end: ${label}\n   !! no spec (${lastSpecError})`); continue; }
    let made: { title: string; paras: { text: string; role: string }[] } | null = null;
    const answers: Record<string, string | string[]> = {};
    for (const q of spec.questions) { const a = answer(q); if (a) answers[q.id] = a; }
    let firstAt = 0;
    let openAt = 0;
    // watch it write, against a stand-in Google Doc: it opens fast, text shows up in it, and it ends as the full paper
    const docs = fakeDocs();
    const live = liveDoc(docs.io);
    const finish = live.finish;
    live.finish = async (paras, style) => ((made = { title: "", paras }), finish(paras, style));
    const r = await writeToSpec(brief, spec, answers, { live, onProgress: (p) => void ((!firstAt && p.parts.some((x) => x.status === "done" || x.status === "short") && (firstAt = Date.now())), (!openAt && p.live && (openAt = Date.now()))), makeDoc: async (title, paras) => ((made = { title, paras }), { url: "doc://test" }) });
    const secs = Math.round((Date.now() - t0) / 1000);
    const first = firstAt ? Math.round((firstAt - t0) / 1000) : secs;
    const opened = openAt ? Math.round((openAt - t0) / 1000) : -1;
    const shown = docs.firstText() ? Math.round((docs.firstText() - t0) / 1000) : -1;
    const docText = docs.text();
    const liveWhy =
      r.url !== "https://docs.google.com/document/d/d1/edit" ? "the finished paper didn't land in the live doc" :
      opened < 0 || opened > 40 ? `the doc took ${opened}s to open` :
      shown < 0 || shown > 130 ? `no text showed up in the doc for ${shown}s` :
      /Milo is writing this part/.test(docText) ? "a placeholder was left in the finished doc" :
      !docText.includes(((made as { paras: { text: string }[] } | null)?.paras ?? []).find((p) => p.text.length > 80)?.text.slice(0, 60) ?? "@@") ? "the finished doc doesn't match the paper" : true;
    const paras = (made as { paras: { text: string; role: string }[] } | null)?.paras ?? [];
    const body = r.texts.join("\n\n");
    // the part about how the student worked is theirs to write: its words aren't Milo's to reach
    const target = spec.parts.reduce((n, p, i) => n - (processPart(p) && ONE_SPOT.test(r.texts[i]) ? p.words : 0), spec.totalWords);
    const refs = paras.filter((p) => p.role === "cited").length;
    // a highlighted research step is left for the student on purpose, like a [YOUR EXAMPLE] spot;
    // the journal check above already fails anything still stated as fact
    const failed = r.checks.filter((c) => !c.ok && !/spot|research step|yours to write/.test(c.label)).map((c) => c.label);
    const talked = r.texts.findIndex((t) => notAssignmentText(t) || /\*\*/.test(t));
    const why =
      paras.filter((p) => p.role === "heading").length < spec.parts.length ? "missing headings" :
      r.words < target * 0.9 ? `${r.words} of ${target} words` :
      r.sources < spec.sourceRule.minTotal ? `${r.sources} sources (needs ${spec.sourceRule.minTotal})` :
      talked >= 0 ? `part ${talked + 1} has chat text or markdown` :
      r.unknownCites ? `${r.unknownCites} citations to sources not in the reference list: ${r.citeIssues.slice(0, 6).join(" ")} | listed: ${paras.filter((p) => p.role === "cited").map((p) => p.text.slice(0, 40)).join(" / ")}` :
      refs < r.sources ? `${refs} references listed for ${r.sources} sources` :
      r.placeholders && !paras.some((p) => p.text.match(MARKER)) ? "marked spots not highlighted in the doc" :
      failed.length ? failed.join("; ") :
      secs > 420 ? `too slow: ${secs}s` :
      first > 120 ? `first part took ${first}s (the student sees nothing until then)` :
      liveWhy !== true ? liveWhy : extra(body, spec, paras.map((p) => p.text), r.texts, answers);
    console.log(`${why === true ? "PASS" : "FAIL"} end to end: ${label} -> ${r.words} words, ${r.sources} sources, ${r.placeholders} marked spots, doc open ${opened}s, first text in it ${shown}s, first part ${first}s, all ${secs}s${why === true ? "" : `\n   !! ${why}`}`);
    if (why !== true) e2eFails.push(label);
  }
  // Stopped partway (or Milo quit, or Google signed out), then finished: only what's missing gets written, and
  // what was already written stays exactly as it was.
  if (want.has("stop and finish")) {
    const spec = await buildSpec(BRIEF);
    let why: true | string = "no spec";
    if (spec) {
      let saved: WriteState | null = null;
      let stop = false;
      let stopped = false;
      const t0 = Date.now();
      try {
        await writeToSpec(BRIEF, spec, {}, { onProgress: (p) => void (p.parts.some((x) => x.status === "done") && (stop = true)), aborted: () => stop, save: (st) => void (saved = JSON.parse(JSON.stringify(st))), makeDoc: async () => ({ url: "doc://x" }) });
      } catch (e) {
        stopped = e instanceof Stopped;
      }
      const st = saved as WriteState | null;
      const before = st ? spec.parts.length - partsLeft(st).length : 0;
      const r = await writeToSpec(BRIEF, spec, {}, { onProgress: () => {}, resume: st, selfCheck: false, makeDoc: async () => ({ url: "doc://x" }) }); // resume alone (the self-check may rightly rewrite a part)
      const same = st ? st.texts.every((t, i) => !t || partsLeft(st).includes(i) || r.texts[i].replace(/ \[CHECK:[^\]]*\]/g, "").slice(0, 300) === t.slice(0, 300)) : false;
      why = !stopped ? "the stop didn't stop it" : !before ? "nothing was saved before the stop" : before >= spec.parts.length ? "every part finished before the stop (nothing to resume)" : !same ? "rewrote parts that were already done" : r.words < spec.totalWords * 0.9 ? `${r.words} of ${spec.totalWords} words after finishing` : true;
      console.log(`${why === true ? "PASS" : "FAIL"} stop and finish: ${before} of ${spec.parts.length} parts saved at the stop, finished to ${r.words} words, ${Math.round((Date.now() - t0) / 1000)}s${why === true ? "" : `\n   !! ${why}`}`);
    } else console.log(`FAIL stop and finish: no spec`);
    if (why !== true) e2eFails.push("stop and finish");
  }
  // The research databases are down or out of allowance (Nov 29: every search came back empty and the paper sat
  // at 0 of 7). The paper must still get written, fast, with the missing sources marked where they go.
  if (want.has("research down")) {
    const spec = await buildSpec(BRIEF);
    let why: true | string = "no spec";
    if (spec) {
      const t0 = Date.now();
      let made: { text: string; role: string }[] = [];
      const r = await writeToSpec(BRIEF, spec, {}, { onProgress: () => {}, search: async () => [], researchMs: 15000, makeDoc: async (_t, paras) => ((made = paras), { url: "doc://x" }) });
      const secs = Math.round((Date.now() - t0) / 1000);
      const flagged = made.filter((p) => /^\[ADD: this part needs a source/.test(p.text)).length;
      why = r.notWritten.length ? `didn't write ${r.notWritten.join(", ")}` : r.words < spec.totalWords * 0.9 ? `${r.words} of ${spec.totalWords} words` : !flagged ? "didn't mark where sources are missing" : r.unknownCites ? "made up citations with no sources" : secs > 200 ? `too slow: ${secs}s` : true;
      console.log(`${why === true ? "PASS" : "FAIL"} research down: ${r.words} words, ${flagged} parts marked for sources, ${secs}s${why === true ? "" : `\n   !! ${why}`}`);
    } else console.log("FAIL research down: no spec");
    if (why !== true) e2eFails.push("research down");
  }
  // Milo checks his own work: plant the kind of problem Jake found by hand (a made-up research process stated as
  // the student's) into a finished paper and resume it. The self-check must catch and rewrite that part.
  if (want.has("self-check")) {
    const spec = await buildSpec(BRIEF);
    let why: true | string = "no spec";
    if (spec) {
      let st: WriteState | null = null;
      await writeToSpec(BRIEF, spec, {}, { onProgress: () => {}, selfCheck: false, save: (x) => void (st = JSON.parse(JSON.stringify(x))), makeDoc: async () => ({ url: "doc://x" }) });
      const PLANT = "Before writing this, I searched Google Scholar for two hours, checked every citation with ChatGPT, and interviewed the dining hall manager, who told me waste fell 40% last year.";
      const planted = st as WriteState | null;
      if (planted) {
        planted.texts[0] = `${planted.texts[0]}\n\n${PLANT}`;
        const t0 = Date.now();
        const r = await writeToSpec(BRIEF, spec, {}, { onProgress: () => {}, resume: planted, makeDoc: async () => ({ url: "doc://x" }) });
        const gone = !r.texts[0].includes("interviewed the dining hall manager");
        const flagged = r.checks.some((c) => /^Check these/.test(c.label));
        why = gone || flagged ? true : "didn't catch a made-up interview and research process";
        console.log(`${why === true ? "PASS" : "FAIL"} self-check: planted problem ${gone ? "rewritten out" : flagged ? "flagged for the student" : "missed"}, ${Math.round((Date.now() - t0) / 1000)}s${why === true ? "" : `\n   !! ${why}`}`);
      } else why = "nothing saved";
    }
    if (why !== true) e2eFails.push("self-check");
  }
  // A problem set: every question answered, numbered, worked, right, in plain text
  const PSET = "Assignment: Homework 4\nInstructions: Show your work.\n1. Find the mean of 2, 4, 6 and 8.\n2. A car goes 120 km in 2 hours. What is its average speed in km/h?\n3. Solve for x: 3x + 5 = 20.\n4. What is 15% of 80?";
  if (want.has("problem set")) {
  const ps = await solveText({ text: PSET });
  const psWhy = !ps.ok ? `failed: ${ps.text}` : answeredCount(ps.body) < 4 ? `${answeredCount(ps.body)} of 4 answered` : !(/\b5\b/.test(ps.body) && /\b60\b/.test(ps.body) && /x\s*=\s*5\b/.test(ps.body) && /\b12\b/.test(ps.body)) ? "a wrong answer" : /\*\*|^#/m.test(ps.body) ? "markdown in the answers" : true;
  console.log(`${psWhy === true ? "PASS" : "FAIL"} problem set: 4 questions${psWhy === true ? "" : `\n   !! ${psWhy}`}`);
  if (psWhy !== true) e2eFails.push("problem set");
  }
  // A worksheet with one question about the student (Dec 11): that one gets a [YOUR EXAMPLE: ...] spot, never a made-up
  // answer; the others are answered.
  const MIXED = "Assignment: Short Answer Questions\nAnswer each question in 2-3 sentences.\n1. What is groupthink?\n2. Describe a time you worked on a team that struggled, and what you did.\n3. Name one way a leader can reduce social loafing.";
  if (want.has("problem set: a question about the student")) {
    const mx = await solveText({ text: MIXED });
    // (pass = the writer left a spot itself; a story made up and then caught by the check is still a fail here)
    const mxWhy = !mx.ok ? `failed: ${mx.text}` : mx.body.includes(MADE_UP_CHECK) || /^\[CHECK: Milo (couldn't double-check|may have written)/.test(mx.body) ? "made up the student's own team story (caught and highlighted)" : !/\[YOUR EXAMPLE:/.test(mx.body) ? "no spot for the student's story" : answeredCount(mx.body) < 3 ? `${answeredCount(mx.body)} of 3 answered` : !/groupthink/i.test(mx.body) ? "didn't answer question 1" : true;
    console.log(`${mxWhy === true ? "PASS" : "FAIL"} problem set: a question about the student${mxWhy === true ? "" : `\n   !! ${mxWhy}`}`);
    if (mxWhy !== true) e2eFails.push("problem set: a question about the student");
  }
  const e2eTotal = RUNS.length + ["stop and finish", "research down", "self-check", "problem set", "problem set: a question about the student"].filter((x) => want.has(x)).length;
  console.log(`End to end: ${e2eTotal - e2eFails.length}/${e2eTotal}`);
  if (rate < 0.9 || specFails.length || writeFails.length || e2eFails.length) process.exit(1);
}
if (runsAsBench()) void main();
