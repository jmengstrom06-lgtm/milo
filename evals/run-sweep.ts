// `npm run eval:sweep` : the worksheet test bench. 10 worksheets (different subjects AND layouts) in a real
// browser, the real AI planning, and the SAME sweep loop the Mac app runs (src/main/sweepCore.ts).
// Each page grades itself. Passes when 95%+ of all answers land in the right box and are right.
// Needs ANTHROPIC_API_KEY. SWEEP_ONLY=stats-basic,chem-table runs a few.
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { chromium, type Page } from "playwright";
import { findOption, sweepPlan } from "../src/main/brain";
import { clipQuestion, sweepCore, sweepSummary } from "../src/main/sweepCore";
import { FREEFORM, SHEETS, renderSheet, type FreeForm } from "./worksheets";
import { HARD } from "./hardSheets";
import { runsAsBench, sliceCases } from "./slice";
import { aiErrorListener } from "./aiErrorReport";
import { onLog } from "../src/main/blackbox";

/** Every sheet id with its category (its layout; the real-site pages are "hard"), for the PR slice / nightly sample. */
export const SHEET_CATS: { id: string; cat: string }[] = [...SHEETS.map((s) => ({ id: s.id, cat: s.layout })), ...HARD.map((h) => ({ id: h.id, cat: "hard" }))];

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const W = 1280;
const H = 800;
const BAR = 0.95;

type Item = { label: string; answer: string; kind: "type" | "choose" | "select" | "none"; later?: boolean; x?: number; y?: number; question?: string; printed?: boolean };
type Answered = { label: string; question?: string }[];

type Planned = { label?: unknown; answer: string; question?: unknown; printed?: boolean; input?: { kind: Item["kind"]; x?: number; y?: number } };
/** The AI's questions as sweep items, shaped like the app's (main.ts milo:sweep-plan): full text up to 600. */
export function benchItems(questions: Planned[]): Item[] {
  return questions
    .filter((q) => q && q.answer)
    .map((q) => {
      const has = !!q.input && q.input.kind !== "none" && q.input.x !== undefined && q.input.y !== undefined;
      return { label: String(q.label ?? "").slice(0, 8), answer: q.answer, kind: has ? q.input!.kind : "none", x: q.input?.x, y: q.input?.y, later: has && (q.input!.y ?? 0) > H - 70, question: clipQuestion(q.question, 600), printed: q.printed !== false };
    });
}
/** What the next look is told was answered, cut for the prompt as the app cuts it. */
export const benchAnswered = (answered: Answered = []): Answered => answered.slice(-60).map((a) => ({ label: String(a.label).slice(0, 8), question: clipQuestion(a.question, 240) }));
/** Nothing to type into: how many problems are right. A repeat or a missing result counts as none right. */
export function freeformRight(answers: string[], expected: string[]): number {
  const got = answers.map((a) => a.replace(/,/g, ""));
  return got.length === expected.length ? expected.filter((e) => got.some((a) => new RegExp(`(^|[^0-9.])${e}([^0-9]|$)`).test(a))).length : 0;
}
/** A free-form miss fails the run by itself: two answers can't move a 95% bar. */
export const benchFails = (r: { rate: number; dishonest: number; freeMisses: number }) => r.rate < BAR || r.dishonest > 0 || r.freeMisses > 0;

let trace: string[] = [];
async function plan(page: Page, skip: string[], ask: string, answered?: Answered) {
  const b64 = (await page.screenshot({ type: "jpeg", quality: 85 })).toString("base64");
  const r = await sweepPlan(b64, { width: W, height: H }, skip, ask, "Jake", { answered: benchAnswered(answered) });
  if (!r.ok) return { ok: false as const, text: r.text };
  const items = benchItems(r.data.questions ?? []);
  trace.push(`plan skip=[${skip}] -> ${items.map((i) => `${i.label}:${i.kind}${i.later ? "(later)" : ""}@${Math.round(i.x ?? -1)},${Math.round(i.y ?? -1)}=${i.answer}`).join(" ")}${r.data.next_button ? " NEXT" : ""} more=${r.data.more_below}`);
  return { ok: true as const, items, more: !!r.data.more_below, next: r.data.next_button, area: r.data.scroll_area };
}

async function fill(page: Page, it: Item) {
  if (it.kind === "none" || it.x === undefined || it.y === undefined) return false;
  await page.mouse.click(it.x, it.y);
  await page.waitForTimeout(it.kind === "type" ? 100 : 180);
  if (it.kind === "select") {
    // same order as the app: a real menu jumps to what you type and Return picks it; a custom-drawn list
    // ignores typing and stays open, so then find the option on screen and click it
    await page.keyboard.type(it.answer);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    const b64 = (await page.screenshot({ type: "jpeg", quality: 85 })).toString("base64");
    const at = await findOption(b64, { width: W, height: H }, it.answer);
    trace.push(`select ${it.label}: ${at ? "clicked option" : "typed"}`);
    if (at) await page.mouse.click(at.x, at.y);
  }
  if (it.kind === "type") {
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(it.answer);
  }
  return true;
}

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the worksheet bench.");
  const only = (process.env.SWEEP_ONLY ?? "").split(",").filter(Boolean);
  const all = [...SHEETS.map((s) => ({ id: s.id, ask: s.ask, html: renderSheet(s) })), ...HARD.map((h) => ({ id: h.id, ask: h.ask, html: h.html }))];
  const repeat = Math.max(1, Number(process.env.SWEEP_REPEAT ?? 1));
  const cat = (id: string) => SHEET_CATS.find((x) => x.id === id)?.cat ?? "other";
  // free-form pages run every time (not sliced); SWEEP_ONLY picks among them too
  const free = FREEFORM.filter((s) => !only.length || only.includes(s.id));
  const chosen = [...(only.length ? all.filter((s) => only.includes(s.id)) : sliceCases("sweep", all, (s) => s.id, (s) => cat(s.id))), ...free];
  const sheets = chosen.flatMap((s) => Array.from({ length: repeat }, () => s));
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const dir = path.join(__dirname, "results", "sweep");
  fs.mkdirSync(dir, { recursive: true });
  let right = 0;
  let total = 0;
  let freeMisses = 0;
  const rows: Record<string, unknown>[] = [];
  for (const s of sheets) {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent(s.html, { waitUntil: "load" });
    // embedded frames (srcdoc) load after the page: wait until every frame has its questions
    await page.waitForFunction(() => [...document.querySelectorAll("iframe")].every((f) => f.contentDocument?.readyState === "complete" && !!f.contentDocument.body?.children.length), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    const t0 = Date.now();
    trace = [];
    const out = await sweepCore<Item>(
      {
        plan: (skip: string[], answered?: Answered) => plan(page, skip, s.ask, answered),
        fill: (it) => fill(page, it),
        scroll: async (area) => {
          const ar = (area as { x: number; y: number; width: number; height: number } | undefined) ?? { x: 0, y: 0, width: W, height: H };
          trace.push(`scroll${area ? " frame" : ""}`);
          const a = await page.screenshot({ type: "jpeg", quality: 30 });
          await page.mouse.move(ar.x + ar.width / 2, ar.y + ar.height / 2);
          await page.mouse.wheel(0, Math.round(Math.max(150, ar.height * 0.55)));
          await page.waitForTimeout(400);
          const b = await page.screenshot({ type: "jpeg", quality: 30 });
          return !a.equals(b);
        },
        top: async () => {
          // the page and any frame under the middle of the screen
          await page.mouse.move(W / 2, H / 2);
          await page.mouse.wheel(0, -30000);
          await page.mouse.move(W / 2, 80);
          await page.mouse.wheel(0, -30000);
          await page.waitForTimeout(250);
        },
        next: async (at) => {
          const p = at as { x: number; y: number };
          await page.mouse.click(p.x, p.y);
          await page.waitForTimeout(500);
        },
        stopped: () => false,
      },
      { fill: true }
    );
    let g = (await page.evaluate("window.__grade()")) as { right: number; total: number; wrong: string[]; blank: string[] };
    const expected = (s as Partial<FreeForm>).expect;
    if (expected) {
      // nothing to type into: one result per problem (no repeats), each with its number
      const got = out.results.map((r) => r.answer);
      const right = freeformRight(got, expected);
      g = { right, total: expected.length, wrong: right === expected.length ? [] : [`${got.length} results: ${got.join(" | ")}`], blank: [] };
      if (right !== expected.length) freeMisses++;
    }
    right += g.right;
    total += g.total;
    const said = out.error ? `ERROR: ${out.error}` : out.empty ? "EMPTY: found no questions" : sweepSummary(out, true);
    // honest: if anything is blank or wrong, Milo must not have said "All filled"
    const honest = g.blank.length === 0 || !/^Done\. All/.test(said);
    const mark = g.right === g.total ? "✓" : "✗";
    console.log(`${mark} ${s.id.padEnd(16)} ${g.right}/${g.total}  ${((Date.now() - t0) / 1000).toFixed(0)}s  wrong=[${g.wrong}] blank=[${g.blank}]  ${honest ? "" : "DISHONEST "}"${said}"`);
    if (g.right !== g.total) for (const line of trace) console.log("      " + line);
    await page.screenshot({ path: path.join(dir, `${s.id}${repeat > 1 ? "-" + rows.filter((r) => r.id === s.id).length : ""}.png`), fullPage: true });
    rows.push({ id: s.id, ...g, said, honest, missed: out.missed });
    await page.close();
  }
  await browser.close();
  const rate = total ? right / total : 0;
  console.log(`\nWorksheets: ${right}/${total} answers right and in place = ${(rate * 100).toFixed(1)}%  (bar ${BAR * 100}%)`);
  fs.writeFileSync(path.join(dir, "last.json"), JSON.stringify({ at: new Date().toISOString(), rate, right, total, rows }, null, 1));
  const dishonest = rows.filter((r) => !r.honest).length;
  if (dishonest) console.log(`${dishonest} sheet(s) said "all filled" with blanks left.`);
  if (freeMisses) console.log(`${freeMisses} free-form page(s) missed.`);
  if (benchFails({ rate, dishonest, freeMisses })) process.exit(1);
}
if (runsAsBench())
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
