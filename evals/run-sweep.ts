// `npm run eval:sweep` : the worksheet test bench. 10 worksheets (different subjects AND layouts) in a real
// browser, the real AI planning, and the SAME sweep loop the Mac app runs (src/main/sweepCore.ts).
// Each page grades itself. Passes when 95%+ of all answers land in the right box and are right.
// Needs ANTHROPIC_API_KEY. SWEEP_ONLY=stats-basic,chem-table runs a few.
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { chromium, type Page } from "playwright";
import { findOption, sweepPlan } from "../src/main/brain";
import { sweepCore, sweepSummary, toldToLeave } from "../src/main/sweepCore";
import { FREEFORM, SHEETS, renderSheet, type FreeForm } from "./worksheets";
import type { PlaceMemory } from "../src/main/samePlace";
import { HARD } from "./hardSheets";
import { runsAsBench, sliceCases } from "./slice";
import { aiErrorListener } from "./aiErrorReport";
import { onLog } from "../src/main/blackbox";
import { runWhole } from "./run-whole";

/** Every sheet id with its category (its layout; the real-site pages are "hard"), for the PR slice / nightly sample. */
export const SHEET_CATS: { id: string; cat: string }[] = [...SHEETS.map((s) => ({ id: s.id, cat: s.layout })), ...HARD.map((h) => ({ id: h.id, cat: "hard" }))];

dotenv.config({ path: path.join(__dirname, "..", ".env") });
/** Typed in, but only what he asked for: everything else must stay empty. Runs when SWEEP_ONLY names it. */
const SOME = [
  { id: "algebra-only", of: "algebra-long", ask: "only do problems 2 and 14", want: ["2", "14"] },
  { id: "algebra-skip", of: "stats-basic", ask: "do this worksheet but skip number 3 and don't put my name", skip: ["3"] },
];
const W = 1280;
const H = 800;
const BAR = 0.95;

type Item = { label: string; answer: string; kind: "type" | "choose" | "select" | "none"; later?: boolean; x?: number; y?: number };

let trace: string[] = [];
async function plan(page: Page, skip: string[], ask: string) {
  const b64 = (await page.screenshot({ type: "jpeg", quality: 85 })).toString("base64");
  const r = await sweepPlan(b64, { width: W, height: H }, skip, ask, "Jake");
  if (!r.ok) return { ok: false as const, text: r.text };
  const items: Item[] = (r.data.questions ?? [])
    .filter((q) => q && q.answer)
    .map((q) => {
      const has = q.input?.kind !== "none" && q.input?.x !== undefined && q.input?.y !== undefined;
      return { label: String(q.label ?? ""), answer: q.answer, kind: has ? q.input.kind : "none", x: q.input?.x, y: q.input?.y, later: has && (q.input.y ?? 0) > H - 70 };
    });
  trace.push(`plan skip=[${skip}] -> ${items.map((i) => `${i.label}:${i.kind}${i.later ? "(later)" : ""}@${Math.round(i.x ?? -1)},${Math.round(i.y ?? -1)}=${i.answer}`).join(" ")}${r.data.next_button ? " NEXT" : ""} more=${r.data.more_below}`);
  return { ok: true as const, items, more: !!r.data.more_below, next: r.data.next_button, area: r.data.scroll_area };
}

/** The printed number of a question of a sheet, from the id of its box. */
const num = (id: string) => String(Number(id.match(/\d+/)?.[0]) + 1);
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

/** The screenshot as grays, decoded in the browser (the app hands samePlace its screen's raw pixels). */
async function grayOfPage(page: Page) {
  const b64 = (await page.screenshot({ type: "png" })).toString("base64");
  const got = await page.evaluate(`(async () => {
    const img = new Image();
    img.src = "data:image/png;base64,${b64}";
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0);
    const p = x.getImageData(0, 0, img.width, img.height).data;
    let s = "";
    for (let i = 0; i < p.length; i += 4) s += String.fromCharCode((p[i] + 2 * p[i + 1] + p[i + 2]) >> 2);
    return { w: img.width, h: img.height, b: btoa(s) };
  })()`) as { w: number; h: number; b: string };
  return { w: got.w, h: got.h, d: new Uint8Array(Buffer.from(got.b, "base64")) };
}

/** The app's plan step for a free-form page: the real AI, and the REAL samePlace code on real screenshots (as
 *  main.ts milo:sweep-plan does it: every look is remembered; places go on the first look and when showing). */
async function placedPlan(page: Page, memory: PlaceMemory, ask: string, skip: string[], show: boolean, first: boolean) {
  const gray = await grayOfPage(page);
  const b64 = (await page.screenshot({ type: "jpeg", quality: 85 })).toString("base64");
  const r = await sweepPlan(b64, { width: W, height: H }, skip, ask, "Jake", { show });
  if (!r.ok) return { ok: false as const, text: r.text };
  const qs = (r.data.questions ?? []).filter((q) => q && q.box && q.answer);
  const printed = qs.map((q) => (q as { printed?: boolean }).printed === true);
  const got = memory.look(gray, qs.map((q, i) => ({ label: String(q.label ?? "").slice(0, 8), box: q.box, answer: q.answer, ...(show ? { printed: printed[i] } : {}) })), 1);
  const items = qs.map((q, i) => {
    const has = q.input?.kind !== "none" && q.input?.x !== undefined && q.input?.y !== undefined;
    return { label: String(q.label ?? "").slice(0, 8), answer: q.answer, kind: has ? q.input.kind : ("none" as const), x: q.input?.x, y: q.input?.y, later: has && (q.input.y ?? 0) > H - 70, ...(show || first ? { place: got[i].place, fuller: got[i].fuller } : {}), ...(show ? { printed: printed[i] } : {}) };
  });
  trace.push(`plan show=${show} -> ${items.map((it, i) => `${it.label}:place${got[i].place}${got[i].fuller ? "(fuller)" : ""}=${it.answer}`).join(" ")}`);
  return { ok: true as const, items, more: !!r.data.more_below, next: r.data.next_button, area: r.data.scroll_area };
}

/** Exactly one result per problem (no repeats, none hidden), each with its own number. */
const freeformRight = (answers: string[], expected: string[]) =>
  answers.length === expected.length && expected.every((e) => answers.filter((a) => new RegExp(`(^|[^0-9.])${e}([^0-9]|$)`).test(a.replace(/,/g, ""))).length === 1);

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the worksheet bench.");
  const only = (process.env.SWEEP_ONLY ?? "").split(",").filter(Boolean);
  const all = [...SHEETS.map((s) => ({ id: s.id, ask: s.ask, html: renderSheet(s) })), ...HARD.map((h) => ({ id: h.id, ask: h.ask, html: h.html }))];
  const repeat = Math.max(1, Number(process.env.SWEEP_REPEAT ?? 1));
  // a whole homework read at once (homeworkAsk.ts): every run, all of it or it fails
  const whole = await runWhole(only, repeat);
  if (only.length && only.every((id) => id.startsWith("whole-"))) process.exit(whole ? 0 : 1);
  const cat = (id: string) => SHEET_CATS.find((x) => x.id === id)?.cat ?? "other";
  // free-form pages run every time (never sliced); SWEEP_ONLY picks among them too
  const free = FREEFORM.filter((s) => !only.length || only.includes(s.id));
  const chosen = [...(only.length ? all.filter((s) => only.includes(s.id)) : sliceCases("sweep", all, (s) => s.id, (s) => cat(s.id))), ...free];
  for (const x of SOME.filter((x) => only.includes(x.id))) chosen.push({ id: x.id, ask: x.ask, html: renderSheet(SHEETS.find((s) => s.id === x.of)!) });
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
    const expected = (s as Partial<FreeForm>).expect;
    let memory: PlaceMemory | null = null;
    if (expected) {
      memory = new (await import("../src/main/samePlace")).PlaceMemory();
      memory.start(s.id);
    }
    let show = false;
    let looks = 0;
    let typed = false; // something on this run has a box to type into
    const out = await sweepCore<Item>(
      {
        plan: (skip) => (memory ? placedPlan(page, memory, s.ask, skip, show, looks++ === 0 || !typed).then((p) => ((typed ||= p.ok && p.items.some((it) => it.kind !== "none")), p)) : plan(page, skip, s.ask)),
        onReadOnly: () => void (show = true),
        fill: (it) => fill(page, it),
        scroll: async (area) => {
          const ar = (area as { x: number; y: number; width: number; height: number } | undefined) ?? { x: 0, y: 0, width: W, height: H };
          trace.push(`scroll${area ? " frame" : ""}`);
          const a = await page.screenshot({ type: "jpeg", quality: 30 });
          await page.mouse.move(ar.x + ar.width / 2, ar.y + ar.height / 2);
          const by = Math.round(Math.max(150, ar.height * 0.55));
          await page.mouse.wheel(0, by);
          memory?.moved({ kind: "down", by, area: ar });
          await page.waitForTimeout(400);
          const b = await page.screenshot({ type: "jpeg", quality: 30 });
          return !a.equals(b);
        },
        top: async () => {
          memory?.moved({ kind: "top" });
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
          memory?.moved({ kind: "next" });
          await page.waitForTimeout(500);
        },
        stopped: () => false,
      },
      { fill: true, leave: toldToLeave(s.ask) }
    );
    let g: { right: number; total: number; wrong: string[]; blank: string[] };
    if (expected) {
      // nothing to type into: judged on what is on the card. A miss fails the whole run (two answers can't move the bar).
      const got = out.results.map((r) => r.answer);
      const ok = freeformRight(got, expected);
      if (!ok) freeMisses++;
      g = { right: ok ? expected.length : 0, total: expected.length, wrong: ok ? [] : [`${got.length} results: ${got.join(" | ")}`], blank: [] };
    } else g = (await page.evaluate("window.__grade()")) as { right: number; total: number; wrong: string[]; blank: string[] };
    // only some: a question he was told to leave is right when it is empty, and a miss when something is in it
    const part = SOME.find((x) => x.id === s.id);
    if (part) {
      const leave = (id: string) => id === "name" || (part.want ? !part.want.includes(num(id)) : part.skip!.includes(num(id)));
      const left = g.blank.filter(leave).length, meant = g.total - g.right - g.wrong.length - g.blank.length;
      g = { right: g.right + left + meant, total: g.total, wrong: g.wrong, blank: g.blank.filter((id) => !leave(id)) };
      const typed = out.results.filter((r) => r.filled && leave(/^\d/.test(r.label) ? `q${parseInt(r.label) - 1}` : "name")).map((r) => r.label);
      if (typed.length) (g.wrong.push(...typed.map((l) => `${l} (he said to leave it)`)), g.right -= typed.length), freeMisses++;
      if (/never saw/.test(sweepSummary(out, true, s.ask))) g.wrong.push("he says he never saw what he was told to leave"), freeMisses++;
    }
    right += g.right;
    total += g.total;
    const said = out.error ? `ERROR: ${out.error}` : out.empty ? "EMPTY: found no questions" : sweepSummary(out, true, s.ask);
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
  if (rate < BAR || dishonest || freeMisses || !whole) process.exit(1);
}
if (runsAsBench())
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
