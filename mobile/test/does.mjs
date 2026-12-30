// What the pictures can't show, in demo mode in a browser: the list follows an answer, lets go when they scroll up, Stop stops, drafts
// stay, a card flips, a date ticks, a chat is renamed, moved and deleted, and Milo's cards open.   node test/does.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const { chromium } = createRequire(path.join(import.meta.dirname, "../../package.json"))("playwright-core"), web = process.env.WEB || "/tmp/phone-web";
const TYPES = { ".js": "text/javascript", ".html": "text/html", ".ttf": "font/ttf", ".webp": "image/webp", ".png": "image/png" };
const server = http.createServer((q, r) => { const p = path.join(web, decodeURIComponent(new URL(q.url, "http://x").pathname)), f = fs.existsSync(p) && fs.statSync(p).isFile() ? p : path.join(web, "index.html"); r.writeHead(200, { "content-type": TYPES[path.extname(f)] ?? "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const at = `http://127.0.0.1:${server.address().port}`, b = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
let bad = 0;
const is = (what, ok, more = "") => (ok || bad++, console.log(`${ok ? "ok  " : "NO  "}${what}${ok ? "" : ` ${more}`}`));
const open = async (to, state = {}) => { const c = await b.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }), p = await c.newPage(); p.setDefaultTimeout(8000); p.on("pageerror", (e) => is("no error on the page", false, e.message)); await p.goto(`${at}${to}?demo=${encodeURIComponent(JSON.stringify(state))}`); await p.waitForTimeout(700); return p; };
const id = (p, t) => p.getByTestId(t).last(), far = (p) => id(p, "chat-scroll").evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)), top = (p) => id(p, "chat-scroll").evaluate((e) => Math.round(e.scrollTop));

{
  const p = await open("/");
  await id(p, "box").fill("What is marginal cost?");
  await id(p, "box-send").click();
  await id(p, "live").waitFor();
  is("a question opens its chat with the answer on its way", (await p.getByText("What is marginal cost?").count()) > 0);
  let most = 0;
  for (let i = 0; i < 12; i++) { await p.waitForTimeout(150); most = Math.max(most, await far(p)); }
  is("the list stays at the newest words", most < 90, `was ${most} away`);
  await id(p, "answer-copy").waitFor();
  is("math in the answer is drawn", (await p.locator('[data-testid="msg-milo"] svg').count()) > 2);
  is("the box is empty again", (await id(p, "box").inputValue()) === "");
  await p.setViewportSize({ width: 390, height: 520 });
  await id(p, "box").fill("Say more");
  await id(p, "box-send").click();
  await p.waitForTimeout(1500);
  await id(p, "chat-scroll").evaluate((e) => (e.scrollTop -= 330));
  await p.waitForTimeout(200);
  const was = await top(p);
  await p.waitForTimeout(1500);
  is("scrolled up, it stays where they read", Math.abs((await top(p)) - was) < 40, `${was} to ${await top(p)}`);
  if (await p.getByTestId("to-end").count()) { await id(p, "to-end").click(); await p.waitForTimeout(700); is("the arrow goes back down", (await far(p)) < 60, String(await far(p))); } else is("there is an arrow to the newest", false);
  await id(p, "answer-copy").waitFor({ timeout: 20000 });
  await id(p, "box").fill("And once more, please");
  await id(p, "box-send").click();
  await p.waitForTimeout(1400);
  await id(p, "box-stop").click();
  await p.waitForTimeout(500);
  is("Stop stops, and what came is kept", (await p.getByTestId("box-stop").count()) === 0 && (await p.getByTestId("live").count()) === 0);
  await id(p, "box").fill("half a thought");
  await id(p, "back").click();
  await p.waitForTimeout(400);
  is("back is Home", await id(p, "home").isVisible());
  await id(p, "menu").click();
  await p.waitForTimeout(400);
  await p.locator('[data-testid^="chat-c"]').first().click();
  await p.waitForTimeout(500);
  is("a draft is still there", (await id(p, "box").inputValue()) === "half a thought");
  await p.context().close();
}
{
  const p = await open("/");
  await id(p, "menu").click();
  await p.waitForTimeout(350);
  const hold = async (t) => { const r = await id(p, t).boundingBox(); await p.mouse.move(r.x + 60, r.y + 20); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(350); };
  await hold("chat-c1"); await id(p, "chat-rename").click(); await id(p, "rename-text").fill("Coffee prices"); await id(p, "rename-yes").click(); await p.waitForTimeout(300);
  is("a chat is renamed", (await id(p, "chat-c1").innerText()).includes("Coffee prices"));
  await hold("chat-c1"); await id(p, "chat-move").click(); await p.waitForTimeout(250); await id(p, "class-pick-k2").click(); await p.waitForTimeout(300);
  is("and moved", (await id(p, "chat-c1").innerText()).includes("US History"));
  await hold("chat-c1"); await id(p, "chat-delete").click(); await p.waitForTimeout(250);
  await id(p, "delete-no").click(); await p.waitForTimeout(300);
  is("Cancel keeps it", (await p.getByTestId("chat-c1").count()) > 0);
  await hold("chat-c1"); await id(p, "chat-delete").click(); await p.waitForTimeout(250); await id(p, "delete-yes").click(); await p.waitForTimeout(300);
  is("and deleted after a yes", (await p.getByTestId("chat-c1").count()) === 0);
  await p.context().close();
}
{
  const p = await open("/chat/c2");
  await id(p, "made-d1").click(); await id(p, "item").waitFor();
  is("a card opens the paper", (await p.getByTestId("page").count()) > 0);
  await id(p, "back").click(); await p.waitForTimeout(300); await id(p, "made-t1").click(); await id(p, "cards").waitFor();
  await id(p, "card-front").click(); await p.waitForTimeout(400);
  is("a card flips", await id(p, "card-got").isVisible());
  await id(p, "card-got").click(); await p.waitForTimeout(400);
  is("the next one shows its front", await id(p, "card-flip").isVisible());
  await p.context().close();
}
{
  const p = await open("/week");
  const t = p.locator('[data-testid^="tick-"]').first(), key = await t.getAttribute("data-testid");
  await t.click(); await p.waitForTimeout(300);
  is("a tick takes it off the list", (await p.getByTestId(key).count()) === 0 || !(await p.getByTestId(key).first().isVisible()));
  await id(p, "week-done").click(); await p.waitForTimeout(200);
  is("and it is under done", (await p.getByTestId(key).count()) > 0);
  await id(p, "date-add").click(); await id(p, "date-title").fill("Dentist form"); await id(p, "date-save").click(); await p.waitForTimeout(400);
  is("a date they typed is there", (await p.getByText("Dentist form").count()) > 0);
  await p.context().close();
}
{
  const p = await open("/chat/c6");
  await id(p, "mac-start").click(); await id(p, "job").waitFor();
  is("nothing says working before the Mac has it", /Waiting/.test(await id(p, "job-state").innerText()));
  await id(p, "job-question").waitFor({ timeout: 20000 });
  await id(p, "job-choice-1").click();
  await id(p, "job-end").waitFor({ timeout: 10000 });
  is("the job ends with what was done", /yours to do/.test(await id(p, "job-end").innerText()));
  await p.context().close();
}
{
  const p = await open("/", { consent: 0 });
  await id(p, "box").fill("Hello"); await id(p, "box-send").click(); await p.waitForTimeout(300); await id(p, "consent-no").click(); await p.waitForTimeout(400);
  is("without a yes nothing is sent, and the words stay", (await id(p, "box").inputValue()) === "Hello" && (await p.getByTestId("live").count()) === 0);
  await p.context().close();
}
await b.close();
server.close();
console.log(bad ? `${bad} wrong` : "all good");
process.exitCode = bad ? 1 : 0;
