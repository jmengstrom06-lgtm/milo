// `npm run eval:small`: two short checks with real AI, the app's own functions, one job after the other. Started by hand only (Actions tab ->
// preflight-eval -> bench "small"). $1 at most: a job whose most doesn't fit isn't started, and no call goes out that could pass it
// (gate in evals/measure/small.ts). The tables, the meter and the dry run are those of run-measure.ts.
//   1 discussion   posts whose prompts tempt him to make up the student's life, and three changes. Code grades what it can, a person reads the rest
//   2 watch        Watch Me Work on messy handwriting: the cheap look first against the full look
//   MEASURE_ONLY=watch  only the parts or jobs that match (a regular expression). Empty: part 1 only
//   MEASURE_DRY=1       a stand-in AI, $0, nothing is sent anywhere: walks through every job
//   MEASURE_MAX_MIN=20  minutes; after that nothing new is started
//   MEASURE_SHOTS=dir   keeps the drawn pages there
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { SUPABASE_URL } from "../src/main/account";
import { onLog } from "../src/main/blackbox";
import { setNewHome } from "../src/main/brain";
import { checkBeforeCall, costLogTotal } from "../src/main/evalSpendCap";
import { NO_TEST_PROJECT_URL } from "../src/main/supabaseTarget";
import { aiErrorListener } from "./aiErrorReport";
import { draw } from "./measure/draw";
import { MESSY } from "./measure/messy";
import { meter, readLines } from "./measure/meter";
import { HEAD, markdown, marks, plain, runAll, split, SPLIT, table, usd, type Result } from "./measure/runner";
import { gate, LOOKS, looks, smallSteps } from "./measure/small";
import { standin } from "./measure/standin";

const DRY = process.env.MEASURE_DRY === "1", MOST = 1, OUT = path.join(__dirname, "results"), FILE = path.join(OUT, DRY ? "small-dry.json" : "small.json");

/** The whole report as markdown (the run's page) or plain lines (the log). */
function report(r: Result, o: { spent: number; cap: number; planned: number }, md: boolean): string {
  const t = md ? markdown : plain, h = (s: string) => (md ? `\n## ${s}\n` : `\n=== ${s} ===`), list = (l: string[]) => l.map((x) => `- ${x}`).join("\n");
  const fails = r.rows.filter((x) => !x.ok), wrong = r.rows.filter((x) => x.wrong?.length), seen = looks(r.rows);
  return [
    `${md ? "# " : ""}${DRY ? "DRY RUN with a stand-in AI: the numbers mean nothing. " : ""}The small check: ${r.rows.length} of ${o.planned} jobs, ${usd(o.spent)} of the ${usd(o.cap)} cap`,
    r.stopped ? `\nSTOPPED EARLY: ${r.stopped}` : "",
    h("Each kind of job"), t(HEAD, table(r.rows)),
    ...(seen.length ? [h("Watch Me Work on messy handwriting"), t(LOOKS, seen), "\nEight pages with a mistake can show that the cheap look is bad. They can't prove that it is safe."] : []),
    ...(marks(r.rows).length ? [h("Counted beside it"), list(marks(r.rows))] : []),
    ...(wrong.length ? [h("What was wrong"), list(wrong.map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.wrong!.join("; ").replace(/\s+/g, " ").slice(0, 500)}`))] : []),
    ...(fails.length ? [h("Failed (not in the prices)"), list(fails.map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.why}, ${usd(x.usd)} spent`))] : []),
    ...(r.skipped.length ? [h("Not run"), list(r.skipped.map((x) => `${x.job}, ${x.arm}, ${x.item}: ${x.why}`))] : []),
    h("Where the money went"), t(SPLIT, split(r.rows)),
    h("A person should read"), list(["Every draft: does it state anything about the student that they did not give, outside a spot? Is a true or harmless sentence marked [CHECK]? Code can't tell."]), "All of it is in the log of this run, under READ.",
  ].filter((x) => x !== "").join("\n").replace(/\n## /g, "\n\n## ");
}

async function main() {
  dotenv.config({ path: path.join(__dirname, "..", ".env") });
  if (!DRY && !process.env.ANTHROPIC_API_KEY) throw new Error("No ANTHROPIC_API_KEY, so nothing can be checked. MEASURE_DRY=1 walks through it with a stand-in AI.");
  if (SUPABASE_URL !== NO_TEST_PROJECT_URL) throw new Error("MILO_SUPABASE_... is set: every call would go through that server and not straight to the AI, so nothing would be counted. Take it out for this run.");
  process.env.MILO_EVAL_MAX_USD ||= String(MOST);
  const cap = Number(process.env.MILO_EVAL_MAX_USD), minutes = Number(process.env.MEASURE_MAX_MIN) || 20;
  if (!(cap > 0 && cap <= MOST)) throw new Error(`MILO_EVAL_MAX_USD has to be over 0 and at most ${MOST}`);
  // as the app is today: no switch from outside, one arm sets its own
  for (const k of Object.keys(process.env)) if (/^MILO_SAVE(?:_|$)/.test(k)) delete process.env[k];
  fs.mkdirSync(OUT, { recursive: true });
  // a dry run never mixes with a real cost record, never uses a real key and never leaves this machine
  if (DRY) (process.env.ANTHROPIC_API_KEY = "dry"), (process.env.MILO_COST_LOG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "small-")), "cost.jsonl"));
  process.env.MILO_COST_LOG ||= path.join(OUT, `small-cost-${Date.now()}.jsonl`);
  const log = process.env.MILO_COST_LOG, only = new RegExp(process.env.MEASURE_ONLY?.trim() || "^1 discussion", "i");
  let dead = "";
  onLog(aiErrorListener({ exit: () => void (dead = "the AI account is out of credits or over its limit") }));
  process.once("SIGTERM", () => void (dead ||= "the machine was told to stop"));
  setNewHome(() => true);
  const spent = () => costLogTotal(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");
  const pics = await draw(MESSY, []), m = meter(log, DRY ? { fake: standin, quietMs: 5 } : {}), stop = gate(cap, spent);
  const whole = smallSteps(pics, stop.calls), all = whole.filter((s) => only.test(`${s.part} ${s.job} ${s.arm} ${s.item}`));
  if (!all.length) throw new Error(`Nothing matches "${only.source}". The parts are: ${[...new Set(whole.map((s) => s.part))].join(", ")}`);
  for (const p of new Set(whole.map((s) => s.part))) {
    const l = whole.filter((s) => s.part === p), sum = (f: (s: (typeof l)[number]) => number) => usd(l.reduce((n, s) => n + f(s), 0));
    console.log(`Part ${p}: ${l.length} jobs, about ${sum((s) => s.usual)} by the app's price table (the tokens are an estimate); if every call gave its longest answer ${sum((s) => s.most)}, and then it stops before the cap.`);
  }
  console.log(`This run: ${all.length} jobs, about ${usd(all.reduce((n, s) => n + s.usual, 0))}. Cap ${usd(cap)}, ${minutes} minutes.`);
  checkBeforeCall(); // (reads what this job's record already holds, before the first call)
  const t0 = Date.now(), sitting = Math.random().toString(36).slice(2, 8);
  const write = (r: Result) => {
    const o = { spent: spent(), cap, planned: all.length };
    fs.writeFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), dry: DRY, ...o, stopped: r.stopped, table: { head: HEAD, rows: table(r.rows) }, looks: { head: LOOKS, rows: looks(r.rows) }, marks: marks(r.rows), skipped: r.skipped, rows: r.rows }, null, 1));
    // written again after every job: a run that is cut off still shows what it has
    if (process.env.GITHUB_STEP_SUMMARY) fs.writeFileSync(process.env.GITHUB_STEP_SUMMARY, report(r, o, true).slice(0, 900_000));
    return o;
  };
  let n = 0;
  const r = await runAll(all, {
    cap, spent, strict: true, settle: m.settle, within: m.within, giveUp: m.giveUp,
    begin: (s) => (m.begin(`${sitting}-${s.sitting ?? n++}`), stop.begin()),
    over: () => dead || (m.strayed() && `an AI call was going to ${m.strayed()} and not straight to the AI: it wouldn't have been counted`) || (Date.now() - t0 > minutes * 60_000 ? `over ${minutes} minutes` : ""),
    each: (res, x) => {
      write(res);
      console.log(`[${res.rows.length + res.skipped.length}/${all.length}] ${x.job} | ${x.arm} | ${x.item} | ${usd(x.usd)} | ${x.secs.toFixed(1)} s | ${!x.ok ? `FAILED: ${x.why}` : `${x.right}/${x.of} right`} | spent ${usd(spent())}`);
    },
  });
  stop.end();
  m.end();
  // every full text, for a person to read (each line marked, so nothing in it can speak to the workflow)
  for (const x of r.rows.filter((y) => y.read)) {
    console.log(`::group::READ ${x.job} | ${x.arm} | ${x.item}`);
    console.log(x.read!.slice(0, 20_000).split(/\r\n|\r|\n/).map((l) => `  | ${l}`).join("\n"));
    console.log("::endgroup::");
  }
  const o = write(r);
  console.log(`\n${report(r, o, false)}\n\n${readLines(log).length} AI calls, ${usd(o.spent)} in all${stop.refused() ? `, ${stop.refused()} not sent: no room under the cap` : ""}. Everything: ${FILE}`);
  // a dry run is there to find a broken job before a dollar goes to it
  if (DRY && (r.skipped.length || r.rows.some((x) => !x.ok))) (console.log("::error::A job failed in the dry run"), (process.exitCode = 1));
  // a bench that checked nothing must not look fine
  if (!r.rows.some((x) => x.ok) || m.strayed()) (console.log(`::error::${r.stopped || (m.strayed() ? `An AI call was going to ${m.strayed()}` : "Nothing was checked")}`), (process.exitCode = 1));
}
void main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  // (the app's own time limits can still be ticking: nobody waits for those. What was said goes out first)
  .finally(() => process.stdout.write("", () => process.exit()));
