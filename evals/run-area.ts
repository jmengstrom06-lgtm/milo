// `npm run eval:area` : the student picks an area with several problems in it. Real AI, real screenshots.
// Milo must start at the FIRST problem in the area (not one in the middle, not one marked wrong), and list every
// other problem in it (none from outside it), so he can go through them all in number order.
// Needs ANTHROPIC_API_KEY. Fails if any case fails.
import path from "node:path";
import dotenv from "dotenv";
import { chromium } from "playwright";
import { teachFromScreen } from "../src/main/brain";
import { inOrder, namedOne } from "../src/renderer/problemQueue";
import { planLesson } from "../src/main/lessonParts";
import { aiErrorListener } from "./aiErrorReport";
import { onLog } from "../src/main/blackbox";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
const W = 1280;
const H = 1150;

const GEO = [
  ["Which layer of the Earth is liquid?", "Outer core"],
  ["Earthquakes get deeper going east from the Peru-Chile trench. Which plate is descending, and in what direction?", ""],
  ["What type of plate boundary forms the Mid-Atlantic Ridge?", ""],
  ["Name the supercontinent that broke apart about 200 million years ago.", ""],
  ["What kind of fault forms where the crust is pulled apart?", ""],
  ["Which seismic waves cannot travel through liquid?", ""],
  ["What is the most common mineral group in Earth's crust?", ""],
  ["Basalt forms from which type of magma?", ""],
  ["What causes the magnetic striping on the seafloor?", ""],
  ["Which scale measures the energy released by an earthquake?", ""],
  ["What type of volcano is Mount Fuji?", ""],
  ["Where do most deep-focus earthquakes occur?", ""],
  ["What drives plate motion at subduction zones?", ""],
];

const page = (extra = "") => `<!doctype html><html><body style="margin:0;font:16px/1.4 -apple-system,Helvetica,Arial;background:#fff;color:#111">
<div style="padding:24px 40px;width:720px">
<h2 style="margin:0 0 6px">GEOL 10113: Practice Test 4, Plate Tectonics</h2><div style="color:#555;margin-bottom:14px">Answer every question. Your score so far: 1 of 2.</div>
${GEO.map(([q, a], i) => `<div style="border:1px solid #ddd;border-radius:8px;padding:10px 14px;margin:0 0 10px;height:66px;box-sizing:border-box;position:relative">
<b>${i + 1}.</b> ${q}
<div style="margin-top:6px;border-bottom:1px solid #999;width:360px;height:20px">${a ? `<span style="color:#15803d">${a} ✓ Correct</span>` : i === 1 ? '<span style="color:#b91c1c">South American plate, west ✗ Incorrect</span>' : ""}</div>
</div>`).join("")}
${extra}</div></body></html>`;

const LETTERED = `<!doctype html><html><body style="margin:0;font:16px/1.4 -apple-system,Helvetica,Arial;background:#fff;color:#111"><div style="padding:24px 40px;width:720px">
<h2>Problem 3: Projectile motion</h2><p>A ball is thrown at 20 m/s at 30° above level ground. Use g = 9.8 m/s².</p>
${["Find the horizontal component of the velocity.", "Find the vertical component of the velocity.", "How long until it reaches its highest point?", "What is its maximum height?", "How long is it in the air?", "How far does it travel horizontally?"].map((q, i) => `<div style="margin:0 0 18px;height:60px"><b>(${"abcdef"[i]})</b> ${q}<div style="border-bottom:1px solid #999;width:300px;height:22px"></div></div>`).join("")}
</div></body></html>`;

type Case = { name: string; html: string; area: { x: number; y: number; width: number; height: number }; ask: string; first: string; all: string[] };
// each geology card is 76px tall (66 + 10 margin), starting at y=110
const card = (n: number) => 110 + (n - 1) * 76;
const CASES: Case[] = [
  { name: "geology, the whole test picked (13 problems, #2 marked wrong)", html: page(), area: { x: 30, y: 100, width: 760, height: card(14) - 100 }, ask: "do the problem on my screen for me", first: "1", all: GEO.map((_, i) => String(i + 1)) },
  { name: "geology, only 4 to 9 picked", html: page(), area: { x: 30, y: card(4) - 6, width: 760, height: card(10) - card(4) }, ask: "solve all of the problems in the area I selected", first: "4", all: ["4", "5", "6", "7", "8", "9"] },
  { name: "lettered parts a to f", html: LETTERED, area: { x: 30, y: 120, width: 760, height: 520 }, ask: "help me with this", first: "a", all: ["a", "b", "c", "d", "e", "f"] },
  { name: "they named one inside the area", html: page(), area: { x: 30, y: 100, width: 760, height: card(14) - 100 }, ask: "do number 7", first: "7", all: [] },
];

const norm = (l: string) => l.toLowerCase().replace(/^(question|problem|q|#|part)\s*/, "").replace(/[().\s]/g, "");

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  const shots = process.env.AREA_SHOTS; // a folder: save what Milo sees for each case (works without a key)
  if (!process.env.ANTHROPIC_API_KEY && !shots) return console.log("No ANTHROPIC_API_KEY: skipping the area bench.");
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const pg = await browser.newPage({ viewport: { width: W, height: H } });
  let fails = 0;
  for (const c of CASES) {
    await pg.setContent(c.html);
    // the app dims everything outside the picked area before Milo looks
    await pg.evaluate((a) => {
      const d = document.createElement("div");
      Object.assign(d.style, { position: "fixed", left: `${a.x}px`, top: `${a.y}px`, width: `${a.width}px`, height: `${a.height}px`, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)", pointerEvents: "none" });
      document.body.appendChild(d);
    }, c.area);
    const jpg = await pg.screenshot({ type: "jpeg", quality: 85 });
    if (shots) (await import("node:fs")).writeFileSync(path.join(shots, `${CASES.indexOf(c) + 1}.jpg`), jpg);
    if (!process.env.ANTHROPIC_API_KEY) continue;
    const b64 = jpg.toString("base64");
    const t0 = Date.now();
    const r = await teachFromScreen(b64, { width: W, height: H }, "do", c.ask, { area: true });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (!r.ok || !r.data.found || !r.data.target) {
      fails++;
      console.log(`FAIL ${c.name}: ${r.ok ? "nothing found" : r.text}`);
      continue;
    }
    const L = r.data;
    // Judge exactly what the app shows (App.tsx look flow): two or more problems (target plus others) run as separate
    // problems and parts are never looked at; one problem with printed parts (a), (b)... runs part by part, as
    // planLesson accepts them (labels printed in the problem, regions inside it, every step tagged, printed order).
    const set = inOrder([{ label: L.target_label || L.topic, box: L.target! }, ...(L.others ?? []).map((o) => ({ label: o.label, box: o }))]);
    // parts as the app hands them to planLesson (main.ts): each part's own box, same pixel units as the target
    const raw = (Array.isArray(L.parts) ? L.parts : []).filter(Boolean).map((p) => ({ label: p.label, starts: p.starts, answer: p.answer, box: { x: p.x, y: p.y, width: p.width, height: p.height } }));
    const plan = set.length < 2 && L.target ? planLesson(L, L.target, raw) : null;
    const list = plan && plan.parts.length > 1 ? plan.parts.map((x) => ({ label: x.label, box: x.box })) : set;
    if (plan && plan.parts.length < 2 && L.parts?.length) console.log(`   (parts not shown by the app: ${plan.why})`);
    const got = list.map((p) => norm(p.label));
    const firstOk = norm(L.target_label ?? "") === c.first || norm(list[0]?.label ?? "") === c.first;
    // the strict per-case checks below are unchanged: starts at the right one, none missing, nothing extra
    const startsRight = norm(list[0]?.label ?? "") === c.first;
    const named = namedOne(c.ask);
    const missing = c.all.filter((x) => !got.includes(x));
    const extra = c.all.length ? got.filter((x) => !c.all.includes(x)) : [];
    const why = named
      ? norm(L.target_label ?? "") !== c.first ? `targeted ${L.target_label} instead of ${c.first}` : true
      : !firstOk || !startsRight ? `starts at ${list[0]?.label} (target ${L.target_label}), should be ${c.first}` : missing.length ? `missed ${missing.join(", ")}` : extra.length ? `listed problems outside the area: ${extra.join(", ")}` : true;
    console.log(`${why === true ? "PASS" : "FAIL"} ${c.name} -> target ${L.target_label}, order ${list.map((p) => p.label).join(" ")} (${secs}s)${why === true ? "" : `\n   !! ${why}`}`);
    if (why !== true) fails++;
  }
  await browser.close();
  if (!process.env.ANTHROPIC_API_KEY) return console.log(`Saved ${CASES.length} screenshots to ${shots} (no key, so nothing was checked).`);
  console.log(`\n${CASES.length - fails} of ${CASES.length} area cases passed`);
  if (fails) process.exit(1);
}
void main();
