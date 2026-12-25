// A whole homework with the real AI, through the app's own list and answers (homeworkAsk.ts, homeworkRun.ts). Part of
// `npm run eval:sweep`; SWEEP_ONLY=whole-file,whole-screens,whole-plants runs these alone. The bar: every question, each
// once, in the order of the page, and every answer right.
import fs from "node:fs";
import path from "node:path";
import { writeClassGuide } from "../src/main/kit";
import { answerThem, groups, listQuestions, misquoted, pick, toldAs, toQuestions, type Page, type Question } from "../src/main/homeworkAsk";
import { dataSummary, docxParts, sheetsFor } from "../src/main/homeworkFile";
import { answerList } from "../src/main/homeworkRun";
import { sweepSummary } from "../src/main/sweepCore";
import { CLASS, CLASS2, DATA, DATA2, groupsDocx, holds, homeworkDocx, KEY, KEY2, sheet } from "./wholeHomework";

const DIR = path.join(__dirname, "fixtures/whole-homework");
const screens = (name: string): Page[] => fs.readdirSync(DIR).filter((f) => f.startsWith(name)).sort().map((f) => ({ b64: fs.readFileSync(path.join(DIR, f)).toString("base64"), type: "image/jpeg" as const }));
const word = (): Page[] => docxParts(homeworkDocx())!.map((p) => ("text" in p ? p : { b64: p.picture.toString("base64"), type: p.type }));
type Want = { name?: RegExp; right: (answer: string) => boolean };
const STATS: Want[] = KEY.map((k) => ({ name: k.name, right: (a) => holds(a, k.numbers) && (!k.words || k.words.test(a)) }));
const PLANTS: Want[] = [/south.*10\.8|10\.8.*south/i, /2\.2/, /60/, /\(?b\)?.*stroma/i, /\(?c\)?.*chlorophyll/i, /ATP[\s\S]*NADPH|NADPH[\s\S]*ATP/i, /couldn't get|photo/i, /^yours to write/i, /46/, /23/].map((r) => ({ right: (a) => r.test(a) }));
const CASES: { id: string; ask?: string; pages: () => Page[]; want: Want[]; said: RegExp }[] = [
  { id: "whole-file", pages: word, want: STATS, said: /^Done\. All 21 questions/ },
  { id: "whole-screens", pages: () => screens("stats-"), want: STATS, said: /^Done\. All 21 questions/ },
  { id: "whole-plants", pages: () => screens("plants-"), want: PLANTS, said: /10 questions/ },
];

const GROUPS: Want[] = KEY2.map((k) => ({ right: (a) => holds(a, k.numbers) && (!k.words || k.words.test(a)) }));
CASES.push(
  { id: "whole-groups", pages: () => docxParts(groupsDocx())!.flatMap((p) => ("text" in p ? [p] : [])), want: GROUPS, said: /^Done\. All 10 questions/ },
  { id: "whole-only16", ask: "Milo, show me the answers but only do problem sixteen in all of its parts.", pages: () => docxParts(groupsDocx())!.flatMap((p) => ("text" in p ? [p] : [])), want: GROUPS.slice(0, 4), said: /^Done\. Problem 16 is answered on the card\. I left out the rest, as you asked\.$/ },
  { id: "whole-only37b", ask: "Do problem 37, but only part b, and 17.", pages: word, want: [STATS[1], STATS[10], STATS[11]], said: /^Done\. .*37b.*17/ },
);

// ---- the words of students: which questions do they mean? --------------------------------------------
const L = (...x: [string, string, string, string[]?][]) => toQuestions(x.map(([problem, part, asks, files]) => ({ section: "", problem, part, extra: "", asks, files: files ?? [] })));
const TWO = L(["16", "a", "hypotheses: SAT scores by parents' education", ["SATMath"]], ["16", "b", "point estimate of the difference", ["SATMath"]], ["16", "c", "p-value of the test", ["SATMath"]], ["16", "d", "conclusion at .05", ["SATMath"]], ["18", "a", "hypotheses: difference in flight delays, Delta and Southwest", ["LateFlights"]], ["18", "b", "sample mean minutes late of each airline", ["LateFlights"]], ["18", "c", "p-value and conclusion", ["LateFlights"]], ["TimeWasted", "", "is less time wasted in successful firms", ["TimeWasted"]], ["Store_Layouts", "", "is the mean amount spent higher for layout A", ["Store_Layouts"]], ["Store_Layouts", "", "is the share buying Tide higher for layout A", ["Store_Layouts"]]);
const ONE = L(["1", "", "define opportunity cost"], ["2", "a", "draw the demand curve"], ["2", "b", "find the equilibrium price"], ["2", "c", "find consumer surplus"], ["3", "", "effect of a price ceiling"], ["4", "a", "marginal cost at 10 units"], ["4", "b", "profit at 10 units"], ["5", "", "name two public goods"], ["6", "", "explain inflation"]);
const [P16, P18, TW, SL] = [["16a", "16b", "16c", "16d"], ["18a", "18b", "18c"], ["TimeWasted"], ["Store_Layouts", "Store_Layouts (2)"]], [Q1, Q2, Q3, Q4, Q5, Q6] = [["1"], ["2a", "2b", "2c"], ["3"], ["4a", "4b"], ["5"], ["6"]];
type Said = [said: string, want: string[] | "ask", before?: { said: string; labels: string[] }];
const SAID: [typeof TWO, Said[]][] = [
  [TWO, [
    ["Milo, show me the answers but only do problem sixteen in all of its parts.", P16],
    ["Show me the answers but only do the first problem on the page.", P16],
    ["do my homework, but do only problems sixteen and eighteen and don't do the last one.", [...P16, ...P18]],
    ["Do problem sixteen on my homework.", P16],
    ["question 18 in my homework", P18],
    ["do problem 16 but only do part B", ["16b"]],
    ["Do problem 16, but only parts b and c.", ["16b", "16c"]],
    ["do 16 b and 18 c", ["16b", "18c"]],
    ["do 16 except part d", ["16a", "16b", "16c"]],
    ["show me the answers for everything except eighteen", [...P16, ...TW, ...SL]],
    ["do my homework but skip the last one", [...P16, ...P18, ...TW]],
    ["just the last problem please", SL],
    ["do the first two problems", [...P16, ...P18]],
    ["do the last two", [...TW, ...SL]],
    ["do the first three problems and skip the one in the middle", [...P16, ...TW]],
    ["do 16, no wait, do 18", P18],
    ["only do the one about the airlines", P18],
    ["do time wasted and the store layout one", [...TW, ...SL]],
    ["do the first part of eighteen", ["18a"]],
    ["now do the rest", [...P18, ...TW, ...SL], { said: "do problem 16", labels: P16 }],
    ["okay now do part c too", ["16b", "16c"], { said: "do problem 16 but only part b", labels: ["16b"] }],
    ["now do part c", ["16c"], { said: "do problem 16 but only part b", labels: ["16b"] }],
    ["show me the answers and keep them short", [...P16, ...P18, ...TW, ...SL]],
    ["do my homework and show your work for every step", [...P16, ...P18, ...TW, ...SL]],
    ["do problem 40", "ask"],
  ]],
  [ONE, [
    ["do 1 and 3 and skip the one in the middle", [...Q1, ...Q3]],
    ["do problems one through three", [...Q1, ...Q2, ...Q3]],
    ["do 2 through 5 but not 4", [...Q2, ...Q3, ...Q5]],
    ["do the odd ones", [...Q1, ...Q3, ...Q5]],
    ["do 1, 2 and 6", [...Q1, ...Q2, ...Q6]],
    ["do number two but just a and c", ["2a", "2c"]],
    ["do all of 4 and only part a of 2", ["2a", ...Q4]],
    ["skip 2b and do everything else", ["1", "2a", "2c", "3", "4a", "4b", "5", "6"]],
    ["do everything after number three", [...Q4, ...Q5, ...Q6]],
    ["only the first one", Q1],
    ["do the second and the fourth", [...Q2, ...Q4]],
    ["answer five", Q5],
    ["I already did 1 and 2, do the others", [...Q3, ...Q4, ...Q5, ...Q6]],
    ["do every other problem starting with the first", [...Q1, ...Q3, ...Q5]],
    ["do the profit one", ["4b"]],
    ["don't do the ones with parts", [...Q1, ...Q3, ...Q5, ...Q6]],
  ]],
];
/** Every sentence at once, `repeat` times. */
async function sentences(repeat: number): Promise<boolean> {
  const t0 = Date.now(), all = SAID.flatMap(([list, says]) => says.flatMap((s) => Array.from({ length: repeat }, () => ({ list, s })))), bad: string[] = [];
  let n = 0, slow = 0;
  const work = async () => {
    for (let x = all.shift(); x; x = all.shift()) {
      const { list, s: [said, want, before] } = x, t = Date.now(), r = await pick(list, said, before ?? null);
      slow = Math.max(slow, Date.now() - t), n++;
      const got = r.ok ? list.filter((q) => r.data.ids.includes(q.id)).map((q) => q.label).join(" ") : `error: ${r.text}`, wish = want === "ask" ? "" : want.join(" ");
      if (got !== wish) bad.push(`"${said}": did [${got}], wanted [${wish}]`);
      else console.log(`   ok "${said}" -> ${r.ok ? toldAs(list, r.data.ids) || (r.data.ask && `asks: ${r.data.ask}`) || got : ""}`);
    }
  };
  await Promise.all([1, 2, 3, 4].map(work));
  console.log(`${bad.length ? "FAIL" : "PASS"} whole-said: ${n - bad.length} of ${n} sentences right, ${((Date.now() - t0) / 1000).toFixed(0)} s in all, the slowest ${(slow / 1000).toFixed(1)} s`);
  for (const b of bad) console.log(`!! whole-said: ${b}`);
  return !bad.length;
}

async function one(c: (typeof CASES)[number]): Promise<boolean> {
  const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1), pages = c.pages();
  const r = await listQuestions(pages, "");
  if (!r.ok) return console.log(`!! ${c.id}: ${r.text}`), false;
  const ask = c.ask ?? "Show me the answers.", chosen = await pick(r.data, ask);
  if (!chosen.ok) return console.log(`!! ${c.id}: ${chosen.text}`), false;
  const list = r.data.filter((q) => chosen.data.ids.includes(q.id)), left = r.data.length - list.length;
  const g: Question[][] = groups(list), listed = secs();
  const out = await answerList(
    {
      read: async (i) => {
        const text = pages.map((p) => ("text" in p ? p.text : "")).join("\n"), { found, gone } = sheetsFor(g[i], r.data, text, [...CLASS, ...CLASS2]);
        const data = [...found.map((f) => dataSummary(f.Title, sheet({ ...DATA, ...DATA2 }[f.Title]))!), ...gone.map((n) => `DATA FILE ${n}: it is not in the class, so nobody can open it.`)].join("\n\n");
        const a = await answerThem(pages, g[i], data, ask);
        return a.ok ? { ok: true, answers: a.data } : a;
      },
      show: () => {},
      stopped: () => false,
    },
    { ok: true, lines: list, groups: g.map((q) => q.map((x) => x.id)), ...(left ? { some: { left, told: toldAs(r.data, chosen.data.ids) } } : {}) },
  );
  const said = sweepSummary(out, false), bad: string[] = [];
  if (out.results.length !== c.want.length) bad.push(`${out.results.length} lines, there are ${c.want.length} questions: ${out.results.map((x) => x.label).join(", ")}`);
  c.want.forEach((w, i) => {
    const x = out.results[i];
    if (!x) bad.push(`question ${i + 1} is missing`);
    else if (w.name && !w.name.test(x.label)) bad.push(`line ${i + 1} is called "${x.label}", not ${w.name}`);
    else if (!w.right(x.answer)) bad.push(`${x.label}: wrong: ${x.answer.slice(0, 160)}`);
  });
  // a number of the answer that is nearly, but not, one of the right ones
  if (c.want === STATS) KEY.forEach((k, i) => { const x = out.results[i], off = x && k.numbers.length ? misquoted(x.answer, k.numbers) : null; if (off) bad.push(`${x.label}: says ${off}, which is nearly the right number: ${x.answer.slice(0, 200)}`); });
  if (!c.said.test(said)) bad.push(`he says: ${said}`);
  console.log(`${bad.length ? "FAIL" : "PASS"} ${c.id}: ${out.results.length} lines, listed after ${listed} s, all after ${secs()} s. "${said}"`);
  for (const x of out.results) console.log(`   ${x.label.padEnd(18)} ${x.answer.replace(/\s+/g, " ").slice(0, 150)}`);
  for (const b of bad) console.log(`!! ${c.id}: ${b}`);
  return !bad.length;
}
/** "a study guide based on problem sixteen": what that problem needs, not the exam, and not its answers. */
async function guide(): Promise<boolean> {
  const t0 = Date.now(), bad: string[] = [], pages = docxParts(groupsDocx())!.flatMap((p) => ("text" in p ? [p] : [])), l = await listQuestions(pages, "");
  if (!l.ok) return console.log(`FAIL whole-guide: ${l.text}`), false;
  const p = await pick(l.data, "Create me a study guide based on problem sixteen in my homework");
  if (!p.ok) return console.log(`FAIL whole-guide: ${p.text}`), false;
  const some = l.data.filter((q) => p.data.ids.includes(q.id)), name = toldAs(l.data, p.data.ids);
  if (name !== "problem 16") bad.push(`it is about "${name || p.data.ask}"`);
  const g = await writeClassGuide({ className: "Statistical Analysis", exam: null, covers: name, fromClass: false, material: { files: [], pdfs: [], syllabus: "", homework: [], notes: [] }, focus: { name, asks: some.map((q) => `${q.label}: ${q.asks}`), title: "" } });
  if (!g.ok) return console.log(`FAIL whole-guide: ${g.text}`), false;
  const all = g.sections.map((s) => `${s.topic}\n${s.points.map((x) => `  - ${x}`).join("\n")}`).join("\n");
  if (!/two|independent|difference/i.test(all) || !/hypothes/i.test(all)) bad.push("it does not teach what problem 16 needs");
  if (all.length < 1200) bad.push(`only ${all.length} characters`);
  console.log(`${bad.length ? "FAIL" : "PASS"} whole-guide: ${g.sections.length} sections, ${all.length} characters, ${((Date.now() - t0) / 1000).toFixed(0)} s\n${all.slice(0, 3500)}`);
  for (const b of bad) console.log(`!! whole-guide: ${b}`);
  return !bad.length;
}
/** true = every one that was run is right */
export async function runWhole(only: string[], repeat: number): Promise<boolean> {
  let good = true;
  // a push runs three of them (its cap is small); the full run before a merge runs all
  if (!only.length && process.env.EVAL_SLICE === "pr") only = ["whole-said", "whole-file", "whole-only16"];
  if (!only.length || only.includes("whole-said")) good = await sentences(repeat);
  if (!only.length || only.includes("whole-guide")) good = (await guide()) && good;
  for (const c of CASES.filter((x) => !only.length || only.includes(x.id))) for (let i = 0; i < repeat; i++) good = (await one(c)) && good;
  return good;
}
