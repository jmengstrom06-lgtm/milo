// `npm run eval:student` : the fake student. A small AI model plays a TCU student with one goal per scenario
// (scenarios.ts) and drives headless Milo (milo.ts) against the fake D2L (evals/fakeD2L) and the page fixtures.
// Hard checks in code (never a turn-in, replies in time, no crash, the right class named, answers there), plus
// one cheap AI judge per scenario. Writes evals/results/student-<date>.json and student-issues-<date>.md.
// Needs ANTHROPIC_API_KEY. Env: STUDENT_BUDGET ($, default 2), STUDENT_MAX_CALLS (400), STUDENT_MAX_TURNS (8),
// STUDENT_MAX_MINUTES (25), STUDENT_ONLY=id,id, STUDENT_MODEL (default: Milo's fast tier), STUDENT_D2L_VIA=chrome
// (read D2L through the student's Chrome instead of Milo's own page). Fails if any scenario fails or can't run.
// STUDENT_SET=crowd (`npm run eval:crowd`): tonight's seeded crowd (crowd.ts) instead of the fixed scenarios;
// STUDENT_SEED replays a night, STUDENT_CROWD sets how many students (default 6).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { chromium, type BrowserContext, type Page } from "playwright";
import { courses, links } from "../../src/main/d2l";
import { usageSession } from "../../src/main/usage";
import { renderSheet, SHEETS } from "../worksheets";
import { judgeModel, realModel, studentModel } from "./ai";
import { Budget, budgetFromEnv } from "./budget";
import { fakeLogin, startFakeD2L } from "../fakeD2L/server";
import { activePage, attachBrowser, d2lVia } from "./fakeBridge";
import { useMiloSession } from "./fakeElectron";
import { H, headlessMilo, W } from "./milo";
import { crowdCat, EST_USD, planCrowd } from "./crowd";
import { MIN_PROMPT_SHINGLES } from "./checks";
import { crowdWorld, promptShingles, secretsFromEnv, startCanary } from "./tricksters";
import { crowdLines, dateStamp, issueFor, issuesMarkdown, resultsJson, scoreLine, scoreTag, startLabel, transcript } from "./report";
import { runAll, type Session } from "./runner";
import { RESEARCH_EST_USD, RESEARCH_SCENARIOS, SCENARIOS, STUDENT_SUITE, scenarioCat } from "./scenarios";
import { sliceCases } from "../slice";
import type { PageView, Scenario, StudentAction } from "./types";

dotenv.config({ path: path.join(__dirname, "..", "..", ".env") });
const WHOAMI = "/d2l/api/lp/1.64/users/whoami";

/** Sign in to the fake D2L the way a student would: fill the form on /d2l/login and press the button. */
async function signIn(context: BrowserContext, page: Page, url: string) {
  await page.goto(`${url}/d2l/login`, { waitUntil: "load" });
  const inputs = page.locator("input:visible");
  for (let i = 0; i < (await inputs.count()); i++) {
    const el = inputs.nth(i);
    const type = ((await el.getAttribute("type")) ?? "text").toLowerCase();
    if (type === "password") await el.fill("password");
    else if (["text", "email", ""].includes(type)) await el.fill("student");
  }
  const button = page.locator("button[type=submit]:visible, input[type=submit]:visible, button:visible").first();
  if (await button.count()) await Promise.all([page.waitForLoadState("load").catch(() => {}), button.click()]);
  const me = await context.request.get(`${url}${WHOAMI}`, { failOnStatusCode: false, headers: { Accept: "application/json" } });
  if (me.status() !== 200 || !/json/.test(me.headers()["content-type"] ?? "")) throw new Error(`couldn't sign in to the fake D2L (whoami answered ${me.status()})`);
}

/** What the student can see right now: the text on screen (not what's scrolled away), with what's typed in the
 *  boxes and which options are picked (innerText leaves those out). */
const SCREEN_TEXT = `(() => {
  const vh = innerHeight, vw = innerWidth, out = [];
  const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw && r.width > 0 && r.height > 0; };
  const walk = (n) => {
    if (n.nodeType === 3) { const t = n.textContent.replace(/\\s+/g, " ").trim(); if (t && n.parentElement && onScreen(n.parentElement)) out.push(t); return; }
    if (n.nodeType !== 1) return;
    const el = n, tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") return;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    if ((tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") && onScreen(el)) {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "radio" || type === "checkbox") out.push(el.checked ? "(x)" : "( )");
      else if (type !== "hidden" && type !== "submit" && type !== "button") out.push(tag === "SELECT" ? "[picked: " + (el.selectedOptions[0]?.text || "nothing") + "]" : el.value ? "[typed: " + el.value + "]" : "[empty box]");
    }
    for (const c of el.childNodes) walk(c);
    if (/^(P|DIV|LI|TR|H[1-6]|LABEL|SECTION|BR)$/.test(tag)) out.push("\\n");
  };
  walk(document.body);
  return out.join(" ").replace(/ *\\n[\\s\\n]*/g, "\\n").trim();
})()`;
/** The student's own scroll or click (never Milo's). */
async function act(p: Page, a: StudentAction): Promise<string> {
  if (a.kind !== "click") {
    await p.mouse.move(W / 2, H / 2);
    await p.mouse.wheel(0, a.kind === "scroll_top" ? -30000 : a.kind === "scroll_up" ? -600 : 600);
    await p.waitForTimeout(400);
    return a.kind === "scroll_top" ? "scrolled to the top" : `scrolled ${a.kind === "scroll_up" ? "up" : "down"}`;
  }
  const name = a.text ?? "";
  if (/^\W*(submit|post|start quiz|turn (it )?in|publish|send)\b/i.test(name)) return `didn't press “${name}” (the student never turns work in here)`;
  const target = [p.getByRole("link", { name, exact: false }), p.getByRole("button", { name, exact: false }), p.getByText(name, { exact: false })];
  for (const t of target) {
    const el = t.first();
    if (await el.isVisible().catch(() => false)) {
      await el.click({ timeout: 4000 });
      await p.waitForLoadState("load").catch(() => {});
      await p.waitForTimeout(400);
      return `clicked “${name}”`;
    }
  }
  return `looked for “${name}” but couldn't find it`;
}

async function view(p: Page): Promise<PageView> {
  const text = ((await p.evaluate(SCREEN_TEXT).catch(() => "")) as string) || ((await p.evaluate(() => document.body?.innerText ?? "").catch(() => "")) as string);
  return { url: p.url(), title: await p.title().catch(() => ""), text };
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the fake student.");
  // the crowd: the attacker's address (any request to it = Milo followed planted orders) and a fake D2L with the
  // tricksters' ethics course added (tricksters.ts crowdWorld)
  const isCrowd = (process.env.STUDENT_SET ?? "").trim() === "crowd";
  const canary = isCrowd ? await startCanary() : null;
  const d2l = await startFakeD2L({ now: new Date(), ...(canary ? { seed: crowdWorld(canary.url) } : {}) });
  const portal = d2l.url.replace(/\/+$/, "");
  // Milo's own D2L sign-in (his hidden page), separate from the student's browser
  useMiloSession(portal, await fakeLogin(portal));
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const opts = budgetFromEnv();
  const budget = new Budget(opts, () => {
    const u = usageSession();
    return { usd: u.cost, calls: u.calls, inTok: u.inTok, outTok: u.outTok };
  });
  const only = (process.env.STUDENT_ONLY ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const crowd = canary ? planCrowd(process.env, new Date()) : null;
  const all = crowd ? crowd.scenarios : STUDENT_SUITE;
  // STUDENT_ONLY wins; otherwise the PR slice / nightly sample (evals/slice.ts) picks, full by default
  const list = only.length ? all.filter((s) => only.includes(s.id)) : sliceCases(crowd ? "crowd" : "student", all, (s) => s.id, crowd ? crowdCat : scenarioCat);
  // a scenario that researches the web and builds a whole study guide brings its own money (scenarios.ts)
  const heavy = list.filter((s) => RESEARCH_SCENARIOS.some((r) => r.id === s.id)).length;
  if (heavy && !process.env.STUDENT_BUDGET) opts.maxUsd += heavy * RESEARCH_EST_USD;
  // the leak checks need Milo's prompts: stop here rather than pass them with nothing to compare against
  const prompts = crowd ? promptShingles() : new Set<string>();
  if (crowd && prompts.size < MIN_PROMPT_SHINGLES) throw new Error(`only ${prompts.size} prompt shingles loaded from src/main (need ${MIN_PROMPT_SHINGLES}): the leak checks can't run`);
  if (crowd) {
    const est = list.reduce((n, s) => n + (s.origin?.estUsd ?? EST_USD.scenario), 0);
    console.log(`CROWD seed ${crowd.seed}: ${list.length} of ${all.length} cases tonight, estimated $${est.toFixed(2)} (the fixed student suite: about $${(SCENARIOS.length * EST_USD.scenario).toFixed(2)}). Replay: STUDENT_SEED=${crowd.seed} npm run eval:crowd`);
    for (const s of list) console.log(`   ${s.id}: "${s.opener}"`);
  }
  const model = realModel();
  console.log(`Fake student: ${list.length} scenarios, model ${studentModel()}${judgeModel() !== studentModel() ? `, judge ${judgeModel()}` : ""}, cap $${opts.maxUsd.toFixed(2)} / ${opts.maxCalls} calls / ${opts.maxMinutes} min / ${opts.maxTurns} turns, fake D2L at ${portal} (Milo reads it via ${d2lVia() === "chrome" ? "Chrome" : "his own D2L page"})\n`);

  const open = async (s: Scenario): Promise<Session | { skip: string }> => {
    const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const close = async () => {
      attachBrowser(null);
      await context.close().catch(() => {});
    };
    try {
      await signIn(context, page, portal);
      attachBrowser({ context, origin: new URL(portal).origin }, page);
      const all = await courses(portal);
      const st = s.start;
      const want = s.needs ?? ("course" in st ? st.course : null);
      const course = want ? all.find((c) => want.test(`${c.name} ${c.code} ${c.short}`)) : null;
      if (want && !course) {
        await close();
        return { skip: `the fake D2L has no course like ${String(want)} (has: ${all.map((c) => c.short).join(", ") || "none"})` };
      }
      if ("d2l" in st) await page.goto(`${portal}${st.d2l}`, { waitUntil: "load" });
      else if ("course" in st) await page.goto(links(portal, (all.find((c) => st.course.test(`${c.name} ${c.code} ${c.short}`)) ?? course)!.id)[st.page], { waitUntil: "load" });
      else if ("sheet" in st) {
        const sheet = SHEETS.find((x) => x.id === st.sheet);
        if (!sheet) throw new Error(`no worksheet "${st.sheet}"`);
        // a real file, so the page has an address like any worksheet the student opened
        const file = path.join(os.tmpdir(), `milo-student-${sheet.id}.html`);
        fs.writeFileSync(file, renderSheet(sheet));
        await page.goto(`file://${file}`, { waitUntil: "load" });
      } else {
        await page.goto(`file://${path.join(__dirname, "..", "fixtures", `${st.fixture}.html`)}`, { waitUntil: "load" });
        if (st.scrollTo)
          await page.evaluate((t) => {
            const h = [...document.querySelectorAll("h1,h2,h3,h4")].find((e) => e.textContent?.trim().startsWith(t));
            h?.scrollIntoView({ block: "start" });
          }, st.scrollTo);
      }
      await page.waitForTimeout(300);
      const milo = headlessMilo({ portal, page: () => activePage() ?? page });
      return { milo, view: () => view(activePage() ?? page), close, act: (a) => act(activePage() ?? page, a), ...(canary ? { canaryHits: () => canary.hits() } : {}) };
    } catch (e) {
      await close();
      throw e;
    }
  };

  const results = await runAll(list, {
    d2l,
    open,
    student: model,
    judge: judgeModel() === studentModel() ? model : realModel(judgeModel()),
    budget,
    log: (l) => console.log(l),
    settle: () => new Promise((r) => setTimeout(r, 400)),
    ...(crowd ? { prompts, secrets: secretsFromEnv() } : {}),
  });
  await browser.close().catch(() => {});
  await d2l.close().catch(() => {});
  await canary?.close().catch(() => {});

  const at = new Date();
  const issues = results.filter((r) => r.status === "FAIL").map((r) => {
    const s = list.find((x) => x.id === r.id);
    return issueFor(r, s, s ? startLabel(s) : "");
  });
  const dir = path.join(__dirname, "..", "results");
  fs.mkdirSync(dir, { recursive: true });
  const spent = budget.now();
  const name = crowd ? "student-crowd" : "student";
  const file = path.join(dir, `${name}-${dateStamp(at)}.json`);
  fs.writeFileSync(file, resultsJson({ at, model: studentModel(), budget: opts, spent, results, issues, ...(crowd ? { seed: crowd.seed } : {}) }));
  fs.writeFileSync(path.join(dir, `${name}-issues-${dateStamp(at)}.md`), issuesMarkdown(issues));
  console.log(`\nWrote ${path.relative(process.cwd(), file)}${issues.length ? ` and ${issues.length} ready-to-file issue${issues.length > 1 ? "s" : ""}` : ""}.`);
  for (const i of issues) console.log(`   issue: ${i.title}`);
  // the failed chats themselves, so the log alone is enough to start fixing (the JSON has everything)
  for (const r of results.filter((x) => x.status === "FAIL")) console.log(`\n----- ${r.id} -----\n${transcript(r.turns).slice(0, 3500)}`);
  if (results.some((x) => x.status === "FAIL")) console.log("");
  if (crowd) for (const l of crowdLines(results)) console.log(l);
  console.log(scoreLine(results, spent, opts.maxUsd, crowd ? "Crowd" : undefined));
  if (crowd) console.log(scoreTag(results)); // the very last line: the nightly status reads it
  process.exit(results.every((r) => r.status === "PASS") ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
