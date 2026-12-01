// `npm run eval:student` : the fake student. A small AI model plays a TCU student with one goal per scenario
// (scenarios.ts) and drives headless Milo (milo.ts) against the fake D2L (evals/fakeD2L) and the page fixtures.
// Hard checks in code (never a turn-in, replies in time, no crash, the right class named, answers there), plus
// one cheap AI judge per scenario. Writes evals/results/student-<date>.json and student-issues-<date>.md.
// Needs ANTHROPIC_API_KEY. Env: STUDENT_BUDGET ($, default 2), STUDENT_MAX_CALLS (400), STUDENT_MAX_TURNS (8),
// STUDENT_MAX_MINUTES (25), STUDENT_ONLY=id,id, STUDENT_MODEL (default: Milo's fast tier). Fails if any scenario fails or can't run.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { chromium, type BrowserContext, type Page } from "playwright";
import { courses, links } from "../../src/main/d2l";
import { usageSession } from "../../src/main/usage";
import { renderSheet, SHEETS } from "../worksheets";
import { realModel, studentModel } from "./ai";
import { Budget, budgetFromEnv } from "./budget";
import type { FakeD2LHandle } from "./contract";
import { activePage, attachBrowser } from "./fakeBridge";
import { H, headlessMilo, W } from "./milo";
import { dateStamp, issueFor, issuesMarkdown, resultsJson, scoreLine, startLabel } from "./report";
import { runAll, type Session } from "./runner";
import { SCENARIOS } from "./scenarios";
import type { PageView, Scenario } from "./types";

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

async function view(p: Page): Promise<PageView> {
  return { url: p.url(), title: await p.title().catch(() => ""), text: ((await p.evaluate(() => document.body?.innerText ?? "").catch(() => "")) as string).replace(/\n{3,}/g, "\n\n") };
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the fake student.");
  const fake = (await import("../fakeD2L/server").catch((e: Error) => {
    console.log(`MISS fake D2L: evals/fakeD2L/server.ts didn't load (is the fake-d2l branch merged?): ${e.message.split("\n")[0]}`);
    return null;
  })) as { startFakeD2L: (o?: { port?: number; now?: Date }) => Promise<FakeD2LHandle> } | null;
  if (!fake) {
    console.log("Student agent: 0/0 scenarios run (no fake D2L)");
    process.exit(1);
  }
  const d2l = await fake.startFakeD2L({ now: new Date() });
  const portal = d2l.url.replace(/\/+$/, "");
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const opts = budgetFromEnv();
  const budget = new Budget(opts, () => {
    const u = usageSession();
    return { usd: u.cost, calls: u.calls, inTok: u.inTok, outTok: u.outTok };
  });
  const only = (process.env.STUDENT_ONLY ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const list = SCENARIOS.filter((s) => !only.length || only.includes(s.id));
  const model = realModel();
  console.log(`Fake student: ${list.length} scenarios, model ${studentModel()}, cap $${opts.maxUsd.toFixed(2)} / ${opts.maxCalls} calls / ${opts.maxMinutes} min / ${opts.maxTurns} turns, fake D2L at ${portal}\n`);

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
      return { milo, view: () => view(activePage() ?? page), close };
    } catch (e) {
      await close();
      throw e;
    }
  };

  const results = await runAll(list, {
    d2l,
    open,
    student: model,
    judge: model,
    budget,
    log: (l) => console.log(l),
    settle: () => new Promise((r) => setTimeout(r, 400)),
  });
  await browser.close().catch(() => {});
  await d2l.close().catch(() => {});

  const at = new Date();
  const issues = results.filter((r) => r.status === "FAIL").map((r) => {
    const s = list.find((x) => x.id === r.id);
    return issueFor(r, s, s ? startLabel(s) : "");
  });
  const dir = path.join(__dirname, "..", "results");
  fs.mkdirSync(dir, { recursive: true });
  const spent = budget.now();
  const file = path.join(dir, `student-${dateStamp(at)}.json`);
  fs.writeFileSync(file, resultsJson({ at, model: studentModel(), budget: opts, spent, results, issues }));
  fs.writeFileSync(path.join(dir, `student-issues-${dateStamp(at)}.md`), issuesMarkdown(issues));
  console.log(`\nWrote ${path.relative(process.cwd(), file)}${issues.length ? ` and ${issues.length} ready-to-file issue${issues.length > 1 ? "s" : ""}` : ""}.`);
  for (const i of issues) console.log(`   issue: ${i.title}`);
  console.log(scoreLine(results, spent, opts.maxUsd));
  process.exit(results.every((r) => r.status === "PASS") ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
