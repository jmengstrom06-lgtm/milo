// Walks every screen and state of the phone app in demo mode and saves pictures.
//   EXPO_PUBLIC_AEVOS=demo npx expo export -p web --output-dir /tmp/phone-web && node test/look.mjs [only this name] [--se|--pro|--max|--small|--keys] [--big]
// It also fails on: an error in the console, words that run out of the screen, a button smaller than 44 points, a control with no name,
// and text with too little contrast on a flat background.
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const req = createRequire(path.join(import.meta.dirname, "../../package.json")), { chromium } = req("playwright-core");
const web = process.env.WEB || "/tmp/phone-web", out = process.env.OUT || "/tmp/phone-look", args = process.argv.slice(2), only = args.find((a) => !a.startsWith("--"));
fs.mkdirSync(out, { recursive: true });
const TYPES = { ".js": "text/javascript", ".html": "text/html", ".ttf": "font/ttf", ".webp": "image/webp", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".css": "text/css" };
const server = http.createServer((q, r) => { const p = path.join(web, decodeURIComponent(new URL(q.url, "http://x").pathname)), f = fs.existsSync(p) && fs.statSync(p).isFile() ? p : path.join(web, "index.html"); r.writeHead(200, { "content-type": TYPES[path.extname(f)] ?? "application/octet-stream" }); fs.createReadStream(f).pipe(r); });
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const at = `http://127.0.0.1:${server.address().port}`;

const tap = (id) => async (p) => { await p.getByTestId(id).last().click(); await p.waitForTimeout(260); };
const type = (id, t) => async (p) => { await p.getByTestId(id).last().fill(t); await p.waitForTimeout(120); };
const wait = (ms) => (p) => p.waitForTimeout(ms);
const hold = (id) => async (p) => { const b = await p.getByTestId(id).last().boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(700); await p.mouse.up(); await p.waitForTimeout(300); };
const down = (id, y) => async (p) => { await p.getByTestId(id).last().evaluate((e, v) => { const s = [e, ...e.querySelectorAll("*")].find((x) => x.scrollHeight > x.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(x).overflowY)); if (s) s.scrollTop = v; }, y); await p.waitForTimeout(250); };
const JOB = (state, more = {}) => ({ offer: null, jobs: [{ state, steps: [{ text: "Opening Problem Set 4 in Chrome", state: "done" }, { text: "Reading the questions", state: "done" }, { text: "Working out problem 2 of 5", state: "doing" }], ...more }] });
const LONG = "Think of it as a tug of war.\n\nWhen the price goes up, two things happen at once:\n\n1. **You sell fewer cups.** That pulls revenue down.\n2. **You earn more on each one.** That pulls it up.\n\nElasticity tells you which one wins:\n\n$$E_d = \\frac{\\%\\Delta Q}{\\%\\Delta P}$$\n\nIf it's bigger than 1, the first one wins, so";
const PDF = { text: "", files: [{ uri: "x", name: "Chapter 6 handout.pdf", type: "application/pdf" }] };
/** name, where, state, what to do there */
const SHOTS = [
  ["first-1-hello", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }],
  ["first-2-promises", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }, [type("name", "maya"), tap("name-go")]],
  ["first-3-ai", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }, [type("name", "maya"), tap("name-go"), tap("safe-go")]],
  ["first-4-signin", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }, [type("name", "maya"), tap("name-go"), tap("safe-go"), tap("ai-yes")]],
  ["first-5-code", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }, [type("name", "maya"), tap("name-go"), tap("safe-go"), tap("ai-yes"), type("email", "maya@tcu.edu"), tap("email-go"), wait(700)]],
  ["first-6-classes", "/", { account: { state: "none", name: "", email: "" }, empty: true, consent: 0 }, [type("name", "maya"), tap("name-go"), tap("safe-go"), tap("ai-no"), tap("look-around"), wait(200), type("class-name", "stats, us history, micro"), tap("class-add")]],
  ["home", "/", {}],
  ["home-new", "/", { empty: true, account: { state: "guest", email: "" }, mac: { linked: false } }],
  ["home-typing", "/", {}, [type("box", "What does the Fed do when prices go up?")]],
  ["home-listening", "/", {}, [tap("box-mic"), wait(200)]],
  ["home-add", "/", {}, [tap("box-add")]],
  ["home-solve", "/", {}, [tap("room-solve")]],
  ["home-write", "/", {}, [tap("room-write")]],
  ["home-offline", "/", { net: { online: false } }],
  ["home-again", "/", { account: { state: "again" } }],
  ["home-month-warn", "/", { month: { percent: 76, level: "warn", resets: "2027-01-01", left: { homework: 24, paper: 3 } } }],
  ["home-month-small", "/", { month: { percent: 92, level: "small", resets: "2027-01-01", left: { homework: 6, paper: 0 } } }],
  ["home-month-paused", "/", { month: { percent: 100, level: "paused", resets: "2027-01-01" } }],
  ["home-full", "/", { net: { full: true } }],
  ["home-old-dates", "/", { due: { read: "old" }, mac: { on: false } }],
  ["home-consent", "/", { consent: 0 }, [type("box", "What is a z-score?"), tap("box-send")]],
  ["home-due", "/", {}, [tap("due-0")]],
  ["chats", "/", {}, [tap("menu")]],
  ["chats-search", "/", {}, [tap("menu"), type("chat-search", "mac")]],
  ["chats-none-found", "/", {}, [tap("menu"), type("chat-search", "zebra")]],
  ["chats-hold", "/", {}, [tap("menu"), hold("chat-c1")]],
  ["chats-delete", "/", {}, [tap("menu"), hold("chat-c1"), tap("chat-delete")]],
  ["chats-rename", "/", {}, [tap("menu"), hold("chat-c1"), tap("chat-rename")]],
  ["chats-empty", "/", { empty: true, account: { state: "guest", email: "" } }, [tap("menu")]],
  ["chat-math", "/chat/c1", {}],
  ["chat-math-top", "/chat/c1", {}, [down("chat-scroll", 0)]],
  ["chat-math-middle", "/chat/c1", {}, [down("chat-scroll", 620)]],
  ["chat-files", "/chat/c5", {}],
  ["chat-made", "/chat/c2", {}],
  ["chat-code", "/chat/c3", {}],
  ["chat-live", "/chat/c4", { live: { chatId: "c4", words: LONG, steps: [] } }],
  ["chat-live-steps", "/chat/c4", { live: { chatId: "c4", words: "", steps: [{ text: "Reading what you asked", state: "done" }, { text: "Finding real sources", state: "done" }, { text: "Writing it", state: "doing" }] } }],
  ["chat-thinking", "/chat/c4", { live: { chatId: "c4", words: "", steps: [] } }],
  ["chat-hold", "/chat/c3", {}, [tap("answer-more")]],
  ["chat-wrong", "/chat/c3", {}, [tap("answer-more"), tap("msg-wrong")]],
  ["chat-offline", "/chat/c3", { net: { online: false } }],
  ["chat-gone", "/chat/nothing", {}],
  ["mac-offer", "/chat/c6", {}],
  ["mac-offer-files", "/chat/c6", { offer: { chatId: "c6", text: "Do my stats Problem Set 4", files: 3 } }],
  ["job-stopping", "/chat/c6", JOB("stopped", { stopping: true, line: "It's stopped on your account, but your Mac hasn't confirmed it. Have a look at it there." })],
  ["job-stopping-now", "/chat/c6", JOB("working", { stopping: true, line: "Stopping..." })],
  ["job-answered", "/chat/c6", JOB("working", { answered: true, line: "Your answer is on its way to your Mac." })],
  ["mac-offer-asleep", "/chat/c6", { mac: { on: false } }],
  ["mac-offer-connect", "/chat/c6", { mac: { linked: false, on: false } }],
  ["job-waiting-asleep", "/chat/c6", { ...JOB("waiting", { steps: [] }), mac: { on: false } }],
  ["job-working", "/chat/c6", JOB("working")],
  ["job-asks", "/chat/c6", JOB("asks", { question: { id: "q", text: "Problem 3 asks for your own survey numbers. Should I use the ones in your sheet, or leave it for you?", choices: ["Use my sheet", "Leave it for me"] } })],
  ["job-done", "/chat/c6", JOB("done", { steps: [{ text: "Opening Problem Set 4 in Chrome", state: "done" }, { text: "Problems 1 to 5", state: "done" }], end: "5 answered. Nothing is handed in: that's yours to do." })],
  ["job-refused", "/chat/c6", JOB("refused", { steps: [], end: "Milo is paused on your Mac. Turn him back on there." })],
  ["snap", "/snap", {}, [wait(900)]],
  ["snap-crop", "/snap", {}, [wait(1500), tap("snap-take"), wait(900)]],
  ["snap-how", "/snap", {}, [wait(1500), tap("snap-take"), wait(900), tap("crop-go"), wait(900)]],
  ["talk", "/talk", {}],
  ["talk-listening", "/talk", {}, [tap("talk-go"), wait(350)]],
  ["talk-answer", "/talk", {}, [tap("talk-go"), wait(5600)]],
  ["talk-offline", "/talk", { net: { online: false } }],
  ["classes", "/classes", {}],
  ["classes-empty", "/classes", { empty: true }],
  ["class", "/class/k1", {}],
  ["class-low", "/class/k1", {}, [down("class", 420)]],
  ["class-made", "/class/k3", {}, [tap("class-tab-made")]],
  ["class-files", "/class/k3", {}, [tap("class-tab-files")]],
  ["class-new", "/class/k5", {}],
  ["study", "/study", {}],
  ["study-new", "/study", { empty: true }],
  ["study-make", "/study", {}, [tap("make-test")]],
  ["study-make-few-left", "/study", { month: { percent: 90, level: "small", resets: "2027-01-01", left: { study_set: 3 } } }, [tap("make-cards")]],
  ["settings-month-left", "/settings", { month: { percent: 40, level: "ok", resets: "2027-01-01", left: { homework: 73, paper: 10 } } }, [down("settings", 120)]],
  ["cards", "/set/t1", {}],
  ["cards-back", "/set/t1", {}, [tap("card-flip")]],
  ["cards-end", "/set/t1", {}, [tap("card-flip"), tap("card-got"), tap("card-flip"), tap("card-again"), tap("card-flip"), tap("card-got"), wait(200)]],
  ["lesson", "/set/t4", {}],
  ["lesson-2", "/set/t4", {}, [tap("lesson-next"), tap("lesson-next")]],
  ["lesson-example", "/set/t4", {}, [tap("lesson-skip")]],
  ["practice", "/set/t2", {}],
  ["practice-wrong", "/set/t2", {}, [type("answer", "3"), tap("answer-hint"), tap("answer-go"), wait(900)]],
  ["practice-how", "/set/t2", {}, [tap("answer-how"), wait(300)]],
  ["test", "/set/t3", {}],
  ["test-result", "/set/t3", {}, [async (p) => { await p.getByTestId("test-next").waitFor(); for (let i = 0; i < 30; i++) { const n = p.getByTestId("test-next"); if (!(await n.count())) break; const a = p.getByTestId("answer"); if (i < 1 && (await a.count())) await a.fill("1.6"); await n.click(); await p.waitForTimeout(120); } await p.getByTestId("test-finish").click(); await p.waitForTimeout(5000); }, tap("result-0")]],
  ["week", "/week", {}],
  ["week-low", "/week", {}, [down("week-list", 480)]],
  ["week-old", "/week", { due: { read: "old" } }],
  ["week-empty", "/week", { empty: true, mac: { linked: false } }],
  ["week-remind", "/week", { remind: { on: true } }, [tap("remind")]],
  ["week-add", "/week", {}, [tap("date-add"), type("date-title", "History essay"), tap("date-timed")]],
  ["library", "/library", {}],
  ["library-search", "/library", {}, [type("lib-search", "new deal")]],
  ["library-empty", "/library", { empty: true }],
  ["item-paper", "/item/d1", {}, [wait(500)]],
  ["item-share", "/item/d1", {}, [wait(300), tap("item-share")]],
  ["item-change", "/item/s1", {}, [wait(300), tap("item-change")]],
  ["item-slides", "/item/s1", {}, [wait(500)]],
  ["item-sheet", "/item/h1", {}],
  ["item-graph", "/item/g1", {}],
  ["item-drawing", "/item/g2", {}, [wait(500)]],
  ["item-plan", "/item/p1", {}],
  ["work", null, {}, [async (p) => { await p.goto(`${at}/library`); await p.getByTestId("lib-work").click(); await p.waitForTimeout(200); await p.locator('[data-testid^="made-"]').first().click(); await p.waitForTimeout(400); }]],
  ["note", null, {}, [async (p) => { await p.goto(`${at}/library`); await p.getByTestId("lib-note").click(); await p.waitForTimeout(200); await p.locator('[data-testid^="made-"]').first().click(); await p.waitForTimeout(400); }]],
  ["note-new", "/note/new?classId=k1", {}],
  ["file-no", "/file/x?title=Essay%20prompt.pdf", {}],
  ["settings", "/settings", {}],
  ["settings-demo", "/settings", { demo: true }],
  ["settings-guest", "/settings", { account: { state: "guest", email: "" } }, [down("settings", 900)]],
  ["settings-guest-ask", "/settings", { account: { state: "guest", email: "" } }, [down("settings", 900), tap("set-out")]],
  ["settings-low", "/settings", {}, [down("settings", 900)]],
  ["settings-month-small", "/settings", { month: { percent: 91, level: "small", resets: "2027-01-01", left: { homework: 6, paper: 0 } }, account: { state: "again" }, net: { online: false }, mac: { on: false } }],
  ["mac", "/mac", {}],
  ["mac-connect", "/mac", { mac: { linked: false, on: false } }],
  ["mac-type", "/mac", { mac: { linked: false, on: false } }, [tap("mac-type"), type("mac-code", "ABCD EFGH IJKL MNOP QRST UVWX"), tap("mac-link"), wait(1100)]],
  ["memory", "/memory", {}],
  ["memory-empty", "/memory", { empty: true }],
  ["writing", "/writing", {}],
  ["privacy", "/privacy", {}],
  ["privacy-low", "/privacy", {}, [down("privacy", 700)]],
  ["delete", "/delete", {}, [type("delete-words", "delete my account")]],
  ["signin", "/signin", { account: { state: "again" } }],
  ["shared", "/shared", { shared: PDF }],
];
const SIZES = { pro: { w: 402, h: 874, top: 59, bottom: 34 }, se: { w: 375, h: 667, top: 20, bottom: 0 }, max: { w: 440, h: 956, top: 62, bottom: 34 }, small: { w: 320, h: 568, top: 20, bottom: 0 }, /** what a keyboard leaves of an iPhone SE */ keys: { w: 375, h: 407, top: 20, bottom: 0 } };
const pick = Object.keys(SIZES).filter((k) => args.includes(`--${k}`)), sizes = pick.length ? pick : ["pro", "se"], scale = args.includes("--big") ? 1.4 : 1;

/** What can be measured on the page itself. */
const look = () => {
  const bad = [], W = innerWidth, lum = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, rgb = (s) => (s.match(/[\d.]+/g) ?? []).map(Number);
  const shows = (e) => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) return false; for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.visibility === "hidden" || +s.opacity === 0 || s.display === "none" || x.getAttribute("aria-hidden") === "true") return false; } const t = document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2))); return !!t && (e.contains(t) || t.contains(e)); };
  const sideways = (e) => { for (let x = e.parentElement; x; x = x.parentElement) if (/auto|scroll/.test(getComputedStyle(x).overflowX) && x.scrollWidth > x.clientWidth + 1) return true; return false; };
  for (const e of document.querySelectorAll('[role="button"],button,[role="tab"],[role="checkbox"],[role="radio"],input,textarea,a')) {
    if (!shows(e)) continue;
    const r = e.getBoundingClientRect(), id = e.dataset.testid || e.closest("[data-testid]")?.dataset.testid || e.tagName, name = e.getAttribute("aria-label") || e.textContent?.trim() || e.getAttribute("placeholder");
    if (!e.dataset.testid && e.type !== "checkbox") bad.push(`no testID: ${name?.slice(0, 40)}`);
    if (!name && id !== "home-sky") bad.push(`no name: ${id}`);
    if ((r.height < 43.5 || r.width < 37.5) && !/^sheet-close|^home-sky|^msg-|^note-read/.test(id) && e.type !== "checkbox" && !e.closest('[data-testid="crop"]')) bad.push(`small ${Math.round(r.width)}x${Math.round(r.height)}: ${id}`);
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (!n.data.trim() || !e || !shows(e) || e.closest("iframe,svg")) continue;
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect();
    if ((r.left < -1 || r.right > W + 1) && !sideways(e)) bad.push(`runs out: ${n.data.slice(0, 40)}`);
    let bg = null, sky = false;
    for (let x = e; x && !bg; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c.length && (c[3] ?? 1) > 0.85) bg = c; if (x.querySelector?.(":scope > svg")) sky = true; }
    const c = rgb(getComputedStyle(e).color), hi = lum(c), lo = lum(bg ?? [11, 9, 16]), k = (Math.max(hi, lo) + 0.05) / (Math.min(hi, lo) + 0.05);
    if (k < 4.5 && !sky && !e.closest('[aria-disabled="true"]')) bad.push(`contrast ${k.toFixed(1)}: ${n.data.slice(0, 30)}`);
  }
  if (document.querySelectorAll('[data-testid="milo"]').length > 1) { const seen = [...document.querySelectorAll('[data-testid="milo"]')].filter(shows).length; if (seen > 1) bad.push(`${seen} Milos`); }
  return [...new Set(bad)];
};
const b = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
let wrong = 0, n = 0;
for (const size of sizes) {
  const s = SIZES[size], ctx = await b.newContext({ viewport: { width: s.w, height: s.h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: "reduce", permissions: ["camera", "microphone"] });
  if (scale !== 1) await ctx.addInitScript((v) => (globalThis.aevosScale = v), scale);
  for (const [name, to, state, steps = []] of SHOTS) {
    if (only && !name.startsWith(only)) continue;
    const p = await ctx.newPage(), said = [];
    p.on("pageerror", (e) => said.push(`error: ${e.message.slice(0, 200)}`));
    p.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource/.test(m.text()) && said.push(`console: ${m.text().slice(0, 200)}`));
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: s.top, bottom: s.bottom, topMax: s.top, bottomMax: s.bottom } }).catch(() => {});
    try {
      if (to) await p.goto(`${at}${to}${to.includes("?") ? "&" : "?"}demo=${encodeURIComponent(JSON.stringify(state))}`);
      await p.waitForTimeout(650);
      for (const f of steps) await f(p);
      await p.waitForTimeout(250);
      said.push(...(await p.evaluate(look)));
    } catch (e) {
      said.push(`stopped: ${String(e.message).split("\n")[0].slice(0, 160)}`);
    }
    await p.screenshot({ path: path.join(out, `${name}${size === "pro" ? "" : `-${size}`}${scale === 1 ? "" : "-big"}.png`) }).catch(() => {});
    n++;
    if (said.length) wrong++, console.log(`${size} ${name}\n   ${said.slice(0, 8).join("\n   ")}`);
    await p.close();
  }
  await ctx.close();
}
await b.close();
server.close();
console.log(`${n} pictures in ${out}, ${wrong} with something to look at`);
process.exitCode = wrong ? 1 : 0;
