// `npm run eval:guide` : Jake's real Geology Lab Final study guide (Nov 30), open in a document viewer, scrolled
// to the practice final at the end. The exact asks that failed, with real AI on real screenshots:
//   - a picked area + "do this for me": start at #1, find every problem in the area, nothing outside it
//   - "go through each of the first ten questions, stop after each one": a set of 1 to 10, one at a time
//   - "do one through thirteen": answers for exactly 1 to 13, read-only page (no "couldn't fill"), never jumps
//     to the top of the doc, answers right against the study guide's own key
//   - a picked area + the fast answers: just the problems in the area, no scrolling
// Needs ANTHROPIC_API_KEY. Fails if any case fails.
import path from "node:path";
import dotenv from "dotenv";
import { chromium, type Page } from "playwright";
import { lastSectionError, scanHeadings, sweepPlan, teachFromScreen, teachSectionAI } from "../src/main/brain";
import { teachSection, type Want } from "../src/main/studySection";
import { runsAsBench, sliceUnits, type Unit } from "./slice";
import { inArea, labelNum, sweepCore, wantedRange, type SweepItemCore } from "../src/main/sweepCore";
import { namedOne, paceFrom, problemSet, wantsAll } from "../src/renderer/problemQueue";
import { aiErrorListener } from "./aiErrorReport";
import { onLog } from "../src/main/blackbox";

dotenv.config({ path: path.join(__dirname, "..", ".env") });
/** The bench's blocks and their categories, for the PR slice and the nightly sample. The lab-by-lab walk is one
 *  block (each step starts from the last). The two guards make no AI call and always run. */
export const UNITS: Unit[] = [
  { id: "picked area 1-13", cat: "teach-set" },
  { id: "first ten, stop after each", cat: "teach-set" },
  { id: "one through thirteen (read-only)", cat: "fast-answers" },
  { id: "picked area 4-9 + fast answers", cat: "fast-answers" },
  { id: "scrolled past #1, one through thirteen", cat: "fast-answers" },
  { id: "study lab by lab", cat: "study" },
];
const W = 1280;
const H = 800;
const FIXTURE = `file://${path.join(__dirname, "fixtures", "geology-study-guide.html")}`;

// the study guide's own answer key, for the questions with one clear answer
const KEY: Record<string, RegExp> = {
  "1": /divergent/i,
  "2": /nazca[\s\S]*east|east[\s\S]*nazca/i,
  "3": /\bB\b|lithosphere is the crust and rigid/i,
  "5": /hematite[\s\S]*magnetite/i,
  "9": /\bB\b|gas cavit|vesicle/i,
  "12": /\bA\b|mudcrack/i,
  "13": /slate[\s\S]*phyllite[\s\S]*schist[\s\S]*gneiss/i,
};

async function open(pg: Page, below = 0) {
  await pg.goto(FIXTURE);
  // the viewer, scrolled the way Jake had it: the practice final heading near the top of the screen
  // (below > 0: scrolled further down, past the start of the questions)
  return pg.evaluate((below) => {
    const h = [...document.querySelectorAll("h2")].find((e) => e.textContent?.startsWith("Practice final"))!;
    const v = document.getElementById("viewer")!;
    v.scrollTop = (h as HTMLElement).offsetTop - 60 + below;
    return (h as HTMLElement).offsetTop - 60;
  }, below);
}
const scrollTop = (pg: Page) => pg.evaluate(() => document.getElementById("viewer")!.scrollTop);
/** Where a question's line sits on screen right now (for drawing an area around some of them). */
const yOf = (pg: Page, n: number) =>
  pg.evaluate((n) => {
    // only the practice final's questions (the lab notes above it have numbered steps too)
    let e = [...document.querySelectorAll("h2")].find((h) => h.textContent?.startsWith("Practice final"))?.nextElementSibling;
    for (; e && e.tagName !== "H2"; e = e.nextElementSibling) if (e.tagName === "P" && e.textContent?.startsWith(`${n}. `)) return Math.round(e.getBoundingClientRect().top);
    return -1;
  }, n);
async function dim(pg: Page, a: { x: number; y: number; width: number; height: number } | null) {
  await pg.evaluate((a) => {
    document.getElementById("dim")?.remove();
    if (!a) return;
    const d = document.createElement("div");
    d.id = "dim";
    Object.assign(d.style, { position: "fixed", left: `${a.x}px`, top: `${a.y}px`, width: `${a.width}px`, height: `${a.height}px`, boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)", pointerEvents: "none", zIndex: "9" });
    document.body.appendChild(d);
  }, a);
}
const shot = async (pg: Page) => (await pg.screenshot({ type: "jpeg", quality: 85 })).toString("base64");
const norm = (l: string) => l.toLowerCase().replace(/^(question|problem|q|#)\s*/, "").replace(/[().\s]/g, "");
const nums = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));

async function main() {
  onLog(aiErrorListener()); // real AI error text in the log; a usage limit stops the run (evals/aiErrorReport.ts)
  if (!process.env.ANTHROPIC_API_KEY) return console.log("No ANTHROPIC_API_KEY: skipping the study guide bench.");
  const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  const pg = await browser.newPage({ viewport: { width: W, height: H } });
  const fails: string[] = [];
  const want = sliceUnits("guide", UNITS);
  let ran = 0;
  const report = (name: string, why: true | string, detail: string) => {
    ran++;
    console.log(`${why === true ? "PASS" : "FAIL"} ${name} -> ${detail}${why === true ? "" : `\n   !! ${why}`}`);
    if (why !== true) fails.push(name);
  };

  // 1. a picked area around questions 1 to 13 + "do this for me" (the area's "Do it" button)
  if (want.has("picked area 1-13")) {
    await open(pg);
    const top = (await yOf(pg, 1)) - 26;
    const bottom = (await yOf(pg, 14)) - 4;
    await dim(pg, { x: 320, y: top, width: 640, height: bottom - top });
    const r = await teachFromScreen(await shot(pg), { width: W, height: H }, "do", "do this for me", { area: true });
    const L = r.ok ? r.data : null;
    const set = L?.target ? problemSet([{ label: L.target_label || L.topic, box: L.target }, ...(L.others ?? []).map((o) => ({ label: o.label, box: o }))], null) : [];
    const got = set.map((p) => norm(p.label));
    const missing = nums(1, 13).filter((n) => !got.includes(n));
    const extra = got.filter((n) => !nums(1, 13).includes(n));
    report("picked area 1-13, 'do this for me'", !L?.found ? "found nothing" : got[0] !== "1" ? `starts at ${got[0]}` : missing.length ? `missed ${missing.join(",")}` : extra.length ? `outside the area: ${extra.join(",")}` : true, `order ${set.map((p) => p.label).join(" ")}`);
  }

  // 2. the voice ask that started at 1 and then froze on "continue"
  if (want.has("first ten, stop after each")) {
    await open(pg);
    await dim(pg, null);
    const ask = "On my screen at the end of this study guide is a practice final. It has twenty seven questions. I want you to go through each of the first ten questions and complete them one by one. Stop after each one, and let me tell you when to move on.";
    const r = await teachFromScreen(await shot(pg), { width: W, height: H }, "do", ask, {});
    const L = r.ok ? r.data : null;
    const range = wantedRange(ask);
    const set = L?.target ? problemSet([{ label: L.target_label || L.topic, box: L.target }, ...(L.others ?? []).map((o) => ({ label: o.label, box: o }))], range) : [];
    const onScreen = set.filter((p) => p.box).length;
    const why = !L?.found ? "found nothing" : norm(L.target_label ?? "") !== "1" ? `started at ${L.target_label}` : !(wantsAll(ask) || range) ? "not seen as a set" : paceFrom(ask) !== "one" ? "didn't hear 'stop after each one'" : set.map((p) => p.label).join(",") !== nums(1, 10).join(",") ? `set is ${set.map((p) => p.label).join(",")}` : onScreen < 8 ? `only ${onScreen} of 10 located on screen` : /continue|tell me when|i'?ll stop|whenever you|ready for (question|number|the next)/i.test(`${L.intro} ${L.summary}`) ? "the lesson still promises to wait for 'continue'" : true;
    report("'first ten, stop after each one'", why, `"${L?.intro}" / "${L?.summary}" target ${L?.target_label}, set ${set.map((p) => `${p.label}${p.box ? "" : "?"}`).join(" ")}, pace ${paceFrom(ask)}`);
  }

  // 3 + 4. the fast answers: "do one through thirteen" over the whole viewer, then inside a picked area
  for (const c of ([
    { unit: "one through thirteen (read-only)", name: "'do one through thirteen' (read-only doc)", ask: "I have a practice final open, and I want you to do questions one through thirteen, please.", area: null as null | [number, number], want: nums(1, 13) },
    { unit: "picked area 4-9 + fast answers", name: "picked area 4-9 + fast answers", ask: "do this for me", area: [4, 10] as [number, number], want: nums(4, 9) },
    { unit: "scrolled past #1, one through thirteen", name: "scrolled down past #1, 'do one through thirteen'", ask: "do one through thirteen", area: null, want: nums(1, 13), below: 560 },
  ] as { unit: string; name: string; ask: string; area: null | [number, number]; want: string[]; below?: number }[]).filter((c) => want.has(c.unit))) {
    const start = await open(pg, c.below ?? 0);
    let area: { x: number; y: number; width: number; height: number } | null = null;
    if (c.area) {
      const t = (await yOf(pg, c.area[0])) - 6;
      area = { x: 320, y: t, width: 640, height: (await yOf(pg, c.area[1])) - 4 - t };
    }
    await dim(pg, area);
    let readOnly = false;
    let minTop = await scrollTop(pg);
    const answers: Record<string, string> = {};
    const out = await sweepCore<SweepItemCore & { answer: string }>(
      {
        plan: async (skip) => {
          // the same as the app's milo:sweep-plan: told about the area, and only questions inside it kept
          const r = await sweepPlan(await shot(pg), { width: W, height: H }, skip, c.ask, "Jake", { area: !!area });
          if (!r.ok) return { ok: false as const, text: r.text };
          return { ok: true as const, more: !!r.data.more_below, items: (r.data.questions ?? []).filter((q) => q && q.answer && (!area || (q.box && inArea(q.box, area)))).map((q) => ({ label: String(q.label ?? ""), answer: q.answer, kind: (q.input?.kind ?? "none") as SweepItemCore["kind"], later: false })) };
        },
        fill: async (it) => ((answers[it.label] = it.answer), false),
        scroll: async () => {
          const before = await scrollTop(pg);
          await pg.evaluate(() => document.getElementById("viewer")!.scrollBy(0, 480));
          await pg.waitForTimeout(150);
          return (await scrollTop(pg)) !== before;
        },
        up: async () => {
          const before = await scrollTop(pg);
          await pg.evaluate(() => document.getElementById("viewer")!.scrollBy(0, -480));
          await pg.waitForTimeout(150);
          minTop = Math.min(minTop, await scrollTop(pg));
          return (await scrollTop(pg)) !== before;
        },
        top: async () => {
          await pg.evaluate(() => (document.getElementById("viewer")!.scrollTop = 0));
          minTop = 0;
        },
        stopped: () => false,
        onReadOnly: () => void (readOnly = true),
      },
      { fill: true, start: "here", noScroll: !!area, range: wantedRange(c.ask) },
    );
    minTop = Math.min(minTop, await scrollTop(pg));
    const got = out.results.map((r) => norm(r.label)).filter((l) => !isNaN(labelNum(l)));
    const missing = c.want.filter((n) => !got.includes(n));
    const extra = got.filter((n) => !c.want.includes(n));
    const wrong = Object.entries(KEY).filter(([n]) => c.want.includes(n) && answers[n] !== undefined && !KEY[n].test(answers[n])).map(([n]) => `${n}: "${answers[n].slice(0, 60)}"`);
    // it may scroll up to the practice final's start, never into the lab notes above it
    const why = out.empty ? "said there were no questions" : minTop < start - 300 ? "went up into the notes / the top of the doc" : !readOnly ? "didn't see the page is read-only" : out.missed.length ? `said it couldn't fill ${out.missed.join(",")}` : missing.length ? `missed ${missing.join(",")}` : extra.length ? `answered ones not asked for: ${extra.join(",")}` : wrong.length ? `wrong vs the key: ${wrong.join("; ")}` : true;
    report(c.name, why, `${got.join(" ")}${readOnly ? " (read-only)" : ""}`);
  }

  // 6. studying lab by lab (Nov 30: "move on to lab two" taught from memory; "lab three" asked ChatGPT)
  if (want.has("study lab by lab")) {
    await pg.goto(FIXTURE);
    await pg.evaluate(() => {
      const h = [...document.querySelectorAll("h2")].find((e) => e.textContent?.startsWith("Lab 1"))!;
      document.getElementById("viewer")!.scrollTop = (h as HTMLElement).offsetTop - 80;
    });
    const deps = {
      capture: async () => ({ b64: await shot(pg), size: { width: W, height: H } }),
      scroll: async (dy: number) => {
        const before = await scrollTop(pg);
        await pg.evaluate((dy) => document.getElementById("viewer")!.scrollBy(0, dy), Math.round(dy));
        await pg.waitForTimeout(120);
        return (await scrollTop(pg)) !== before;
      },
      scan: (sh: { b64: string; size: { width: number; height: number } }) => scanHeadings(sh.b64, sh.size),
      teach: (shots: { b64: string; size: { width: number; height: number } }[], section: string, req: string, next: string | null) => teachSectionAI(shots, section, req, next),
      stopped: () => false,
    };
    const STEPS: { name: string; want: (prev: string, known: string[]) => Want; ask: string; is: RegExp; has: RegExp[]; not: RegExp; next: RegExp }[] = [
      { name: "teach Lab 1 from the guide", want: () => ({ name: "lab 1" }), ask: "go through lab one plate tectonics and teach me everything that's on the screen", is: /lab 1/i, has: [/bathymetry|map clues|san andreas|himalaya/i], not: /streak|cleavage/i, next: /lab 2/i },
      { name: "'move on' -> Lab 2, all of it (to Galena at the bottom)", want: (prev) => ({ after: prev }), ask: "move on", is: /lab 2/i, has: [/streak/i, /hardness/i, /galena/i], not: /bathymetry|subduction|phaneritic/i, next: /lab 3/i },
      { name: "'lab three' by name", want: () => ({ name: "lab 3" }), ask: "move on to lab three", is: /lab 3/i, has: [/phaneritic|porphyritic|felsic|mafic/i, /scoria|obsidian|pumice/i], not: /streak|bathymetry/i, next: /lab 4/i },
      { name: "'go back' -> Lab 2", want: (prev) => ({ before: prev }), ask: "go back", is: /lab 2/i, has: [/streak|hardness/i], not: /phaneritic/i, next: /lab 3/i },
    ];
    let prev = "";
    let known: string[] = [];
    for (const st of STEPS) {
      const t0 = Date.now();
      const r = await teachSection(deps, st.want(prev, known), st.ask, known);
      const secs = Math.round((Date.now() - t0) / 1000);
      if (!r.ok) {
        report(st.name, `failed: ${r.why}${r.why === "teach_failed" ? ` (${lastSectionError})` : ""} (headings seen: ${r.headings.join(" | ")})`, "");
        // keep the walk going from where it should be, so one miss doesn't fail every step after it
        prev = { 0: "Lab 1 Plate tectonics", 1: "Lab 2 Minerals", 2: "Lab 3 Igneous rocks", 3: "Lab 2 Minerals" }[STEPS.indexOf(st)] ?? prev;
        known = r.headings;
        continue;
      }
      const all = [r.lesson.intro, ...r.lesson.steps.map((x) => `${x.say} ${x.write}`), r.lesson.summary, r.lesson.notes].join(" ");
      const missing = st.has.filter((re) => !re.test(all));
      const why = !st.is.test(r.section) ? `taught "${r.section}"` : missing.length ? `missing what the section says: ${missing.map(String).join(", ")}` : st.not.test(all) ? `pulled in another section: ${String(st.not)}` : !r.next || !st.next.test(r.next) ? `next is "${r.next}"` : /don'?t have (your|the) (handout|guide)|say next|tell me when/i.test(all) ? "says it lacks the handout / promises to wait" : true;
      report(st.name, why, `"${r.section}", ${r.screens} screen${r.screens > 1 ? "s" : ""}, ${r.lesson.steps.length} steps, next "${r.next}" (${secs}s)`);
      prev = r.section;
      known = r.headings;
    }
  }

  // 5. guard: naming one still means one
  report("'answer number 4 in 2-3 sentences' is not a range", wantedRange("answer number 4 in 2-3 sentences") === null ? true : "read as a range", "named");
  report("'do number 7' is one problem", namedOne("do number 7") && !wantsAll("do number 7") ? true : "treated as a set", "named");

  await browser.close();
  console.log(`\n${ran - fails.length} of ${ran} study guide cases passed`);
  if (fails.length) process.exit(1);
}
if (runsAsBench()) void main();
