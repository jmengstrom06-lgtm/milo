// The real app, as a web page in Chrome, against the stand-in server: first open, a question, closing and opening, the Mac.
//   EXPO_PUBLIC_AEVOS_SERVER=same npx expo export -p web --output-dir /tmp/phone-real && WEB=/tmp/phone-real node test/flow.mjs
// `--plain`: over an address that isn't "secure" (as over Wi-Fi), where the browser has no crypto.subtle, no randomUUID and no camera.
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { serve } from "./serve.mjs";
import { pretendMac } from "./pretendMac.mjs";
const { chromium } = createRequire(path.join(import.meta.dirname, "../../package.json"))("playwright-core"), out = process.env.OUT || "/tmp/phone-flow", plain = process.argv.includes("--plain");
const S = await serve({ web: process.env.WEB || "/tmp/phone-real", delay: 12, host: plain ? "0.0.0.0" : "127.0.0.1", mac: pretendMac });
const lan = Object.values(os.networkInterfaces()).flat().find((x) => x.family === "IPv4" && !x.internal)?.address, url = plain && lan ? S.url.replace("127.0.0.1", lan) : S.url, bad = [];
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--no-proxy-server"] }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
let p = await ctx.newPage();
const watch = (x) => (x.on("console", (m) => m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text()) && bad.push(m.text().slice(0, 300))), x.on("pageerror", (e) => bad.push(String(e).slice(0, 300))));
watch(p);
const at = (id) => p.getByTestId(id).last(), tap = (id) => at(id).click({ timeout: 8000 }), type = (id, t) => at(id).fill(t, { timeout: 8000 }), see = (t, ms = 8000) => p.getByText(t).last().waitFor({ timeout: ms }), pic = (n) => p.screenshot({ path: path.join(out, `${n}.png`) });
let step = "";
const did = (n) => ((step = n), console.log(`  ${n}`));
try {
  await p.goto(url);
  console.log(`secure: ${await p.evaluate(() => isSecureContext)}`);
  did("first open"), await type("name", "maya"), await tap("name-go"), await tap("safe-go"), await tap("ai-yes");
  did("sign in"), await type("email", "maya@tcu.edu"), await tap("email-go"), await at("code").waitFor(), await type("code", "123456"), await tap("code-go").catch(() => {});
  await type("class-name", "Statistics").then(() => tap("class-add")).catch(() => {});
  if (await at("classes-go").isVisible().catch(() => false)) await tap("classes-go");
  did("ask"), await at("box").waitFor(), await type("box", "What is marginal cost?"), await tap("box-send"), await see("11th mug");
  await at("box-stop").waitFor({ state: "hidden" }).catch(() => {});
  await pic("answer");
  did("open again"), await p.waitForTimeout(1500), await p.reload(), await see("11th mug"), await p.goto(url), await tap("menu"), await see("What is marginal cost?"), await pic("again");
  did("on the account"), await p.waitForTimeout(3500);
  const rows = [...S.rows.values()].map((r) => r.kind);
  if (!rows.includes("chat")) throw new Error(`no chat on the account: ${rows}`);
  did("another place"), await p.goto(url), await at("box").waitFor(), await type("box", "make me 4 flashcards on the mean"), await tap("box-send"), await see("Statistics: the basics", 15000), await pic("cards");
  did("the Mac"), await p.goto(`${url}/settings`), await at("set-mac").waitFor(), await tap("set-mac");
  const { letters } = await pretendMac(S, { email: "maya@tcu.edu", do: "code" });
  await tap("mac-type");
  await type("mac-code", letters), await tap("mac-link"), await see("MacBook Air"), await pic("mac");
  await pretendMac(S, { email: "maya@tcu.edu", do: "on" });
  did("work on the Mac"), await p.goto(url), await at("box").waitFor(), await type("box", "do my homework, problem set 4"), await tap("box-send"), await tap("mac-start");
  await p.waitForTimeout(1000);
  const { took } = await pretendMac(S, { email: "maya@tcu.edu", do: "on" });
  if (took?.[0]?.text !== "do my homework, problem set 4") throw new Error(`the Mac got ${JSON.stringify(took)}`);
  await pretendMac(S, { email: "maya@tcu.edu", do: "say", state: "asks", steps: [{ text: "Reading the questions", state: "done" }], question: { id: "q1", text: "Use your own survey numbers?", choices: ["Use my sheet", "Leave it"] } });
  await see("Use your own survey numbers?", 9000), await pic("asks"), await p.getByText("Use my sheet").last().click(), await p.waitForTimeout(900);
  const { orders } = await pretendMac(S, { email: "maya@tcu.edu", do: "orders" });
  if (orders?.[0]?.text !== "Use my sheet") throw new Error(`the Mac heard ${JSON.stringify(orders)}`);
  await pretendMac(S, { email: "maya@tcu.edu", do: "say", state: "done", end: "5 answered. Nothing is handed in." }), await see("5 answered", 9000), await pic("done");
  did("an address that is no page"), await p.goto(`${url}/nowhere/at/all`), await see("This page isn't here"), await tap("nowhere-home"), await at("box").waitFor({ timeout: 8000 });
  did("the reviewer's way in, the email typed once");
  const fresh = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  p = await fresh.newPage(), watch(p);
  await p.goto(url), await tap("been"), await tap("safe-go"), await tap("ai-yes"), await type("email", "review@aevos.app"), await tap("email-go"), await at("code").waitFor(), await type("code", "123456");
  await at("box").waitFor({ timeout: 15000 }), await p.goto(`${url}/settings`), await at("set-mac").waitFor(), await see("Leave the demo");
  await fresh.close();
  console.log(bad.length ? `errors in the page:\n${bad.join("\n")}` : "all of it worked, no errors in the page");
} catch (e) {
  await pic("broke").catch(() => {});
  console.log(`BROKE at "${step}": ${String(e.message).slice(0, 500)}\n${bad.join("\n")}`);
  process.exitCode = 1;
}
if (bad.length) process.exitCode = 1;
await b.close(), await S.close();
