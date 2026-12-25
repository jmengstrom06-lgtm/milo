// A whole homework with the real AI, through the app's own list and answers (homeworkAsk.ts, homeworkRun.ts). Part of
// `npm run eval:sweep`; SWEEP_ONLY=whole-file,whole-screens,whole-plants runs these alone. The bar: every question, each
// once, in the order of the page, and every answer right.
import fs from "node:fs";
import path from "node:path";
import { answerThem, groups, listQuestions, misquoted, type Page, type Question } from "../src/main/homeworkAsk";
import { dataFile, dataSummary, docxParts } from "../src/main/homeworkFile";
import { answerList } from "../src/main/homeworkRun";
import { sweepSummary } from "../src/main/sweepCore";
import { CLASS, DATA, holds, homeworkDocx, KEY, sheet } from "./wholeHomework";

const DIR = path.join(__dirname, "fixtures/whole-homework");
const screens = (name: string): Page[] => fs.readdirSync(DIR).filter((f) => f.startsWith(name)).sort().map((f) => ({ b64: fs.readFileSync(path.join(DIR, f)).toString("base64"), type: "image/jpeg" as const }));
const word = (): Page[] => docxParts(homeworkDocx())!.map((p) => ("text" in p ? p : { b64: p.picture.toString("base64"), type: p.type }));
type Want = { name?: RegExp; right: (answer: string) => boolean };
const STATS: Want[] = KEY.map((k) => ({ name: k.name, right: (a) => holds(a, k.numbers) && (!k.words || k.words.test(a)) }));
const PLANTS: Want[] = [/south.*10\.8|10\.8.*south/i, /2\.2/, /60/, /\(?b\)?.*stroma/i, /\(?c\)?.*chlorophyll/i, /ATP[\s\S]*NADPH|NADPH[\s\S]*ATP/i, /couldn't get|photo/i, /^yours to write/i, /46/, /23/].map((r) => ({ right: (a) => r.test(a) }));
const CASES: { id: string; pages: () => Page[]; want: Want[]; said: RegExp }[] = [
  { id: "whole-file", pages: word, want: STATS, said: /^Done\. All 21 questions/ },
  { id: "whole-screens", pages: () => screens("stats-"), want: STATS, said: /^Done\. All 21 questions/ },
  { id: "whole-plants", pages: () => screens("plants-"), want: PLANTS, said: /10 questions/ },
];

async function one(c: (typeof CASES)[number]): Promise<boolean> {
  const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1), pages = c.pages();
  const r = await listQuestions(pages, "Show me the answers.");
  if (!r.ok) return console.log(`!! ${c.id}: ${r.text}`), false;
  const g: Question[][] = groups(r.data), listed = secs();
  const out = await answerList(
    {
      read: async (i) => {
        const names = [...new Set(g[i].flatMap((q) => q.files))];
        const data = names.map((n) => { const f = dataFile(n, CLASS); return (f && dataSummary(n, sheet(DATA[f.Title]))) || `DATA FILE ${n}: it is not in the class, so nobody can open it.`; }).join("\n\n");
        const a = await answerThem(pages, g[i], data, "Show me the answers.");
        return a.ok ? { ok: true, answers: a.data } : a;
      },
      show: () => {},
      stopped: () => false,
    },
    { ok: true, lines: r.data, groups: g.map((q) => q.map((x) => x.id)) },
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
/** true = every one that was run is right */
export async function runWhole(only: string[], repeat: number): Promise<boolean> {
  let good = true;
  for (const c of CASES.filter((x) => !only.length || only.includes(x.id))) for (let i = 0; i < repeat; i++) good = (await one(c)) && good;
  return good;
}
