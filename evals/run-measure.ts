// `npm run eval:measure`: what each kind of job Milo does really costs, and a first honest look at each saving that is still off
// (docs/cost-plan.md, round 2). Real AI, the app's own functions, one job after the other. Started by hand only (Actions tab ->
// preflight-eval -> bench "measure"). It stops by itself: a job whose most doesn't fit under MILO_EVAL_MAX_USD isn't started
// ($12 when nothing is said, never over $15), and past it every call is refused (src/main/evalSpendCap.ts).
//   MEASURE_DRY=1       a stand-in AI, $0, nothing is sent anywhere: walks through every step, and proves that a stop or a failed step loses nothing else
//   MEASURE_ONLY=watch  only the parts or jobs that match (a regular expression)
//   MEASURE_MAX_MIN=110 minutes; after that nothing new is started
//   MEASURE_BREAK=chat  dry only: these steps fail on purpose
// Out: tables here and on the run's own page (no download needed), and everything in evals/results/measure.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { chromium } from "playwright";
import { onLog } from "../src/main/blackbox";
import { setNewHome } from "../src/main/brain";
import { SUPABASE_URL } from "../src/main/account";
import { NO_TEST_PROJECT_URL } from "../src/main/supabaseTarget";
import { checkBeforeCall, costLogTotal } from "../src/main/evalSpendCap";
import { pageText } from "../src/main/report";
import { aiErrorListener } from "./aiErrorReport";
import { doors } from "./measure/electron";
import { meter, readLines } from "./measure/meter";
import { HEAD, kinds, markdown, marks, median, plain, runAll, split, SPLIT, table, tooEarly, usd, VERSUS, versus, type Result, type Row } from "./measure/runner";
import { PAIRS, problemPage, PROBLEMS, SCREEN, type Box } from "./measure/screens";
import { standin } from "./measure/standin";
import { LEFT_OUT, steps, TODAY, useDoors, type Pics } from "./measure/steps";

const DRY = process.env.MEASURE_DRY === "1", MOST = 15, OUT = path.join(__dirname, "results"), FILE = path.join(OUT, DRY ? "measure-dry.json" : "measure.json");

/** Every page drawn once, before the first cent is spent. */
async function draw(): Promise<Pics> {
  const chrome = process.env.PW_CHROME || process.env.CHROMIUM_PATH, browser = await chromium.launch(chrome ? { executablePath: chrome } : {});
  try {
    const wide = await browser.newPage({ viewport: { width: SCREEN.width, height: SCREEN.height }, deviceScaleFactor: SCREEN.scale }), small = await browser.newPage({ viewport: { width: 760, height: 600 }, deviceScaleFactor: 2 });
    const size = (jpg: Buffer) => { for (let i = 2; i < jpg.length; ) { const m = jpg[i + 1], n = jpg.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc3) return { height: jpg.readUInt16BE(i + 5), width: jpg.readUInt16BE(i + 7) }; i += 2 + n; } throw new Error("not a jpeg"); };
    const screens = new Map<string, ReturnType<Pics["screen"]>>(), problems = new Map<string, ReturnType<Pics["problem"]>>(), keep = process.env.MEASURE_SHOTS;
    for (const p of PAIRS) for (const bad of [true, false]) {
      await wide.setContent(p.page(bad));
      const jpg = await wide.screenshot({ type: "jpeg", quality: 85 }), k = SCREEN.scale;
      const planted = await wide.$$eval("[data-at]", (l) => l.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
      if (!planted.length) throw new Error(`${p.id}: nothing planted`);
      screens.set(`${p.id}|${bad}`, { b64: jpg.toString("base64"), size: size(jpg), planted: planted.map((b): Box => ({ x: b.x * k, y: b.y * k, width: b.width * k, height: b.height * k })) });
      if (keep) fs.writeFileSync(path.join(keep, `${p.id}-${bad ? "mistake" : "clean"}.jpg`), jpg);
    }
    for (const p of PROBLEMS) {
      await small.setContent(problemPage(p));
      const jpg = await small.locator("body > div").screenshot({ type: "jpeg", quality: 85 });
      problems.set(p.id, { b64: jpg.toString("base64"), size: size(jpg) });
      if (keep) fs.writeFileSync(path.join(keep, `problem-${p.id}.jpg`), jpg);
    }
    return { screen: (id, bad) => screens.get(`${id}|${bad}`)!, problem: (id) => problems.get(id)! };
  } finally {
    await browser.close();
  }
}

const READ = ["Watch Me Work, one look", "A 5 page paper with sources", "Research report", "Do it for me: a 1,500 word brief in a Google Doc", "Write Like Me, a rewrite", "Practice exam, 10 questions", "Slide deck, 8 slides with sources"];
/** The whole report as markdown (the run's page) or plain lines (the log). */
function report(r: Result, o: { spent: number; cap: number; planned: number }, md: boolean): string {
  const t = md ? markdown : plain, h = (s: string) => (md ? `\n## ${s}\n` : `\n=== ${s} ===`), list = (l: string[]) => l.map((x) => `- ${x}`).join("\n");
  const fails = r.rows.filter((x) => !x.ok), vs = versus(r.rows, TODAY), guesses = r.rows.flatMap((x) => x.lines).filter((l) => l.guess);
  const watch = kinds(r.rows.filter((x) => x.part === "1 watch" && x.ok)).map((g) => {
    const clean = g.filter((x) => /, clean,/.test(x.item)), bad = g.filter((x) => /, one mistake,/.test(x.item)), of = (l: Row[]) => `${l.filter((x) => x.right).length} of ${l.length}`, all = (l: Row[]) => l.reduce((n, x) => n + x.usd, 0) / Math.max(1, l.length);
    return `${g[0].arm}: found ${of(bad)} mistakes, stayed quiet on ${of(clean)} clean screens, a look costs ${usd(all(clean))} on a clean screen and ${usd(all(bad))} on one with a mistake. An hour of 60 to 120 clean looks: ${usd(all(clean) * 60)} to ${usd(all(clean) * 120)}`;
  });
  return [
    `${md ? "# " : ""}${DRY ? "DRY RUN with a stand-in AI: the numbers mean nothing. " : ""}What each job costs: ${r.rows.length} of ${o.planned} jobs, ${usd(o.spent)} of the ${usd(o.cap)} cap`,
    r.stopped ? `\nSTOPPED EARLY: ${r.stopped}` : "",
    h("Each kind of job"), "One job from start to end, with a cold cache (questions in a chat and looks at the screen share theirs, as in one sitting). The cache columns, calls and tokens are an average job's.\n", t(HEAD, table(r.rows)),
    ...(watch.length ? [h("Watch Me Work"), list(watch)] : []),
    ...(vs.length ? [h("Each saving against today, on the same material"), t(VERSUS, vs), "\nThe small numbers here can show that a saving is bad. They can't prove that it is safe."] : []),
    ...(marks(r.rows).length ? [h("Counted beside it"), list(marks(r.rows))] : []),
    h("Where the money went"), t(SPLIT, split(r.rows)),
    ...(r.rows.some((x) => x.wrong?.length) ? [h("What was wrong"), list(r.rows.filter((x) => x.wrong?.length).map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.wrong!.join("; ").replace(/\s+/g, " ").slice(0, 500)}`))] : []),
    ...(fails.length ? [h("Failed (not in the prices)"), list(fails.map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.why}, ${usd(x.usd)} spent`))] : []),
    ...(r.skipped.length ? [h("Not run"), list(r.skipped.map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.why}`))] : []),
    ...(guesses.length ? [h("Calls that gave no count back"), `${guesses.length}, counted at a high guess: ${usd(guesses.reduce((n, l) => n + l.usd, 0))} in all.`] : []),
    h("A person should read"), list([...READ.filter((j) => r.rows.some((x) => x.job === j && x.read)).map((j) => `${j}: is it good, and with a switch on as good as without?`), "The sources whose notes have a number that isn't on their page (above): made up, or only written another way?"]), "All of it is in the log of this run, under READ.",
    h("Not measured here"), list(LEFT_OUT),
  ].filter((x) => x !== "").join("\n").replace(/\n## /g, "\n\n## ");
}

async function main() {
  dotenv.config({ path: path.join(__dirname, "..", ".env") });
  if (!DRY && !process.env.ANTHROPIC_API_KEY) throw new Error("No ANTHROPIC_API_KEY, so nothing can be measured. MEASURE_DRY=1 walks through it with a stand-in AI.");
  if (!DRY && tooEarly(Date.now())) throw new Error("Not before January 1, 2027 (Chicago time): December's test money is used up.");
  if (SUPABASE_URL !== NO_TEST_PROJECT_URL) throw new Error("MILO_SUPABASE_... is set: every call would go through that server and not straight to the AI, so nothing would be counted. Take it out for this run.");
  process.env.MILO_EVAL_MAX_USD ||= "12";
  const cap = Number(process.env.MILO_EVAL_MAX_USD), minutes = Number(process.env.MEASURE_MAX_MIN) || 110;
  if (!(cap > 0 && cap <= MOST)) throw new Error(`MILO_EVAL_MAX_USD has to be over 0 and at most ${MOST}`);
  // measured as the app is today: no switch from outside, one arm sets its own
  for (const k of Object.keys(process.env)) if (/^MILO_SAVE(?:_|$)/.test(k)) delete process.env[k];
  fs.mkdirSync(OUT, { recursive: true });
  // a dry run never mixes with a real cost record, never uses a real key and never leaves this machine
  if (DRY) (process.env.ANTHROPIC_API_KEY = "dry"), (process.env.MILO_COST_LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "measure-")), "cost.jsonl"));
  process.env.MILO_COST_LOG ||= path.join(OUT, `measure-cost-${Date.now()}.jsonl`);
  const log = process.env.MILO_COST_LOG, only = process.env.MEASURE_ONLY ? new RegExp(process.env.MEASURE_ONLY, "i") : null, broken = DRY && process.env.MEASURE_BREAK ? new RegExp(process.env.MEASURE_BREAK, "i") : null;
  let dead = "";
  onLog(aiErrorListener({ exit: () => void (dead = "the AI account is out of credits or over its limit") }));
  process.once("SIGTERM", () => void (dead ||= "the machine was told to stop"));
  setNewHome(() => true);
  useDoors(doors);
  const pics = await draw(), reading = pageText(fs.readFileSync(path.join(__dirname, "fixtures/geology-study-guide.html"), "utf8")), m = meter(log, DRY ? { fake: standin, quietMs: 5 } : {});
  const all = steps(pics, reading, m.found).filter((s) => !only || only.test(`${s.part} ${s.job} ${s.arm}`)).map((s) => (broken?.test(`${s.part} ${s.job}`) ? { ...s, run: async () => { throw new Error("broken on purpose"); } } : s));
  const plan = (f: (s: (typeof all)[number]) => number, l = all) => l.reduce((n, s) => n + f(s), 0);
  console.log(`${all.length} jobs. Expected about ${usd(plan((s) => s.usual))}; if every one cost the most we think it can: ${usd(plan((s) => s.most))}. Cap ${usd(cap)}, ${minutes} minutes.`);
  for (const p of new Set(all.map((s) => s.part))) { const l = all.filter((s) => s.part === p); console.log(`  ${p}: ${l.length} jobs, about ${usd(plan((s) => s.usual, l))}`); }
  checkBeforeCall(); // (reads what this job's record already holds, before the first call)
  const t0 = Date.now(), sitting = Math.random().toString(36).slice(2, 8), spent = () => costLogTotal(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");
  const write = (r: Result) => {
    const o = { spent: spent(), cap, planned: all.length };
    fs.writeFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), dry: DRY, ...o, stopped: r.stopped, table: { head: HEAD, rows: table(r.rows) }, versus: { head: VERSUS, rows: versus(r.rows, TODAY) }, split: { head: SPLIT, rows: split(r.rows) }, marks: marks(r.rows), skipped: r.skipped, leftOut: LEFT_OUT, rows: r.rows }, null, 1));
    // written again after every job: a run that is cut off still shows what it has
    if (process.env.GITHUB_STEP_SUMMARY) fs.writeFileSync(process.env.GITHUB_STEP_SUMMARY, report(r, o, true).slice(0, 900_000));
    return o;
  };
  let n = 0;
  const r = await runAll(all, {
    cap, spent, settle: m.settle, within: m.within, giveUp: m.giveUp,
    begin: (s) => m.begin(`${sitting}-${s.sitting ?? n++}`),
    over: () => dead || (m.strayed() && `an AI call was going to ${m.strayed()} and not straight to the AI: it wouldn't have been counted`) || (Date.now() - t0 > minutes * 60_000 ? `over ${minutes} minutes` : ""),
    each: (res, x) => {
      write(res);
      console.log(`[${res.rows.length + res.skipped.length}/${all.length}] ${x.job} | ${x.arm} | ${x.item} | ${usd(x.usd)} | ${x.secs.toFixed(1)} s | ${!x.ok ? `FAILED: ${x.why}` : x.of ? `${x.right}/${x.of} right` : "read it"} | spent ${usd(spent())}`);
    },
  });
  m.end();
  // what he made, for a person to read (each line marked, so nothing in it can speak to the workflow)
  for (const x of r.rows.filter((y) => y.read)) {
    console.log(`::group::READ ${x.job} | ${x.arm} | ${x.item}`);
    console.log(x.read!.slice(0, 20_000).split(/\r\n|\r|\n/).map((l) => `  | ${l}`).join("\n"));
    console.log("::endgroup::");
  }
  const o = write(r), lines = readLines(log);
  console.log(`\n${report(r, o, false)}\n\n${lines.length} AI calls, ${usd(o.spent)} in all. Everything: ${FILE}`);
  // a bench that measured nothing must not look fine
  if (!r.rows.some((x) => x.ok) || m.strayed()) (console.log(`::error::${r.stopped || (m.strayed() ? `An AI call was going to ${m.strayed()}` : "Nothing was measured")}`), (process.exitCode = 1));
}
void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  // (the app's own time limits can still be ticking: nobody waits for those. What was said goes out first)
  .finally(() => process.stdout.write("", () => process.exit()));
