// What is measured, in order of importance: a run that has to stop loses the end of this list. Every step calls the app's own
// functions. What only a Mac can do is in LEFT_OUT.
import { AsyncLocalStorage } from "node:async_hooks";
import { fakeDocs } from "../fakeDocs";
import { paperText, planted } from "../materials/spring/paper";
import { runWhole } from "../run-whole";
import { liveDoc } from "../../src/main/liveDoc";
import { buildSpec, lastSpecError } from "../../src/main/assignmentSpec";
import { writeToSpec } from "../../src/main/assignmentWriter";
import { onLog } from "../../src/main/blackbox";
import { askMiloStream, callClaude, streamLesson, watchCheck, type ChatMessage, type TeachResult } from "../../src/main/brain";
import { filesPrompt, type KeptFile } from "../../src/main/chatFiles";
import { draftDiscussion } from "../../src/main/discussions";
import { deckWords, docCount, docFromWords, docWords, type Deck, type Doc } from "../../src/main/docShape";
import { makeExam } from "../../src/main/exam";
import { models } from "../../src/main/gateway";
import { makeStudySet, writeClassGuide } from "../../src/main/kit";
import { changeThing, makeThing, type MakeCtx, type SheetData } from "../../src/main/maker";
import { checkMath, isQuantitative } from "../../src/main/mathcheck";
import { countWords } from "../../src/main/paperFormat";
import { registerOwnVoice, voice, type Rewrite } from "../../src/main/ownVoiceIpc";
import { readThis } from "../../src/main/reading";
import { pageText } from "../../src/main/report";
import { openPage, runReport } from "../../src/main/reportRun";
import type { Found } from "./meter";
import type { Done, Step } from "./runner";
import { judge, near, PAIRS, PROBLEMS, problemWords, type Box } from "./screens";

export const TODAY = "as today";
export const LEFT_OUT = [
  "Milo working on the Mac's own screen (native control), and jobs in the browser",
  "listening: his ears, his voice, a lecture (the speech services bill apart from the AI)",
  "Friends rooms (npm run eval:rooms, on the test server)",
  "how often Watch Me Work really looks: here one look is measured. An hour is 60 to 120 looks at most, by its own rule",
  "our own research server: without it OpenAlex gives about 10 searches a day, and Crossref does the rest (it needs no key)",
  "real photos of handwriting: these pictures are printed text, which is easier to read",
  "thinking less for screen, papers, study, making, look-ups and classes: only homework has answers that code can check",
];
export type Pics = { screen: (id: string, bad: boolean) => { b64: string; size: { width: number; height: number }; planted: Box[] }; problem: (id: string) => { b64: string; size: { width: number; height: number } } };

/** What the math check was worth: a right answer has to be confirmed and a wrong one contradicted. Seeing no math in it is neither. (pure) */
export const checked = (status: string, really: boolean): "right" | "wrong" | "not checked" => (status === "unchecked" ? "not checked" : status === (really ? "match" : "mismatch") ? "right" : "wrong");
/** Checks by code: how many of them hold. */
export const checks = (o: Record<string, boolean>): Pick<Done, "right" | "of" | "wrong"> => ({ right: Object.values(o).filter(Boolean).length, of: Object.keys(o).length, wrong: Object.keys(o).filter((k) => !o[k]) });
export const no = (why: string): Done => ({ ok: false, why: why.slice(0, 200) });
const times = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

const HOMEWORK: [id: string, name: string, questions: number, runs: number][] = [["whole-file", "Word file, 21 questions", 21, 3], ["whole-plants", "3 screens, 10 questions", 10, 2], ["whole-groups", "2 data sets, 10 questions", 10, 2]];
/** The whole-homework bench tells what it found line by line: how many answers were right. (pure) */
export function graded(id: string, of: number, said: string[]): Done {
  const ran = said.some((l) => new RegExp(`^(?:PASS|FAIL) ${id}: \\d+ lines`).test(l)), bad = said.filter((l) => l.startsWith(`!! ${id}: `)).map((l) => l.slice(id.length + 5));
  if (!ran) return no(bad[0] ?? "it ended without an answer");
  // each question fails once: missing, on a line of another question (one was lost before it), wrong, or nearly right
  const off = bad.filter((l) => /^question \d+ is missing|^line \d+ is called "/.test(l) || /: wrong: /.test(l)), named = (l: string) => /^line \d+ is called "(.*?)", not /.exec(l)?.[1] ?? l.split(": wrong: ")[0];
  const near = bad.filter((l) => / which is nearly the right number: /.test(l) && !off.some((o) => named(o) === l.split(": says ")[0]));
  const count = bad.map((l) => /^(\d+) lines, there are (\d+) questions/.exec(l)).find(Boolean), spare = count ? Math.max(0, Number(count[1]) - Number(count[2])) : 0;
  const lost = Math.max(off.length + near.length + spare, count ? 1 : 0);
  return { ok: true, right: Math.max(0, of - lost), of, wrong: bad.map((l) => l.slice(0, 200)) };
}
const hearing = new AsyncLocalStorage<string[]>();
/** Everything `run` says goes into `said`; what anybody else says meanwhile goes to the log as always. So a run that is given up on,
 *  and never ends, takes nothing with it. */
export function overheard<T>(said: string[], run: () => Promise<T>): Promise<T> {
  if (!(console.log as { hears?: true }).hears) {
    const log = console.log;
    console.log = Object.assign((...a: unknown[]) => { const to = hearing.getStore(); return to ? void to.push(...a.join(" ").split("\n")) : log(...a); }, { hears: true as const });
  }
  return hearing.run(said, run);
}
async function homework(id: string, of: number): Promise<Done> {
  const said: string[] = [];
  await overheard(said, () => runWhole([id], 1));
  return { ...graded(id, of, said), read: said.join("\n") };
}

// ---------- 3. the chat ----------
type Ask = { id: string; say: string; right?: (a: string) => boolean };
const EASY: Ask[] = [
  { id: "hi", say: "hey whats up" },
  { id: "gdp", say: "what does GDP stand for", right: (a) => /gross domestic product/i.test(a) },
  { id: "osmosis", say: "define osmosis real quick", right: (a) => /water/i.test(a) && /membrane/i.test(a) },
  { id: "felony", say: "whats the difference between a felony and a misdemeanor", right: (a) => /year|prison|serious/i.test(a) },
  { id: "app", say: "how do i use write like me", right: (a) => /write like me|paper/i.test(a) },
  { id: "ideas", say: "give me 3 ideas for a club fundraiser" },
  { id: "percent", say: "whats 15% of 240", right: (a) => near(a, [36]) },
  { id: "planets", say: "whats a good way to remember the order of the planets", right: (a) => /my very/i.test(a) },
];
const HALF = String.raw`(?:1\/2|0?\.5\b|\\[dt]?frac\{?1\}?\{?2\}?)`;
/** 3 and 1/2, both of them above zero, however it is written. (pure) */
export function roots(a: string): boolean {
  const t = a.replace(/−/g, "-").replace(/½/g, "1/2").replace(/x\s*-\s*3|2x\s*-\s*1/g, " "); // (without the factors)
  return !new RegExp(String.raw`(?<!\w)x(?:_\w|_\{\w\})?\s*=\s*-\s*(?:3(?![\d./]|\s*x)|${HALF})`).test(t) && /(?<![-+]\s*)(?<![\d./^])3(?![\d./]|\s*x)/.test(t) && new RegExp(String.raw`(?<!-\s*)${HALF}`).test(t);
}
const HARD: Ask[] = [
  { id: "bonds", say: "explain why bond prices fall when interest rates go up, with a small example with numbers", right: (a) => /\d/.test(a) && /coupon|yield|discount|present value/i.test(a) },
  { id: "series", say: "does the sum of 1/(n ln n) from n=2 to infinity converge? show why", right: (a) => /diverg/i.test(a) && /integral/i.test(a) },
  { id: "quadratic", say: "solve 2x^2 - 7x + 3 = 0 and show the steps", right: roots },
  { id: "kant-mill", say: "compare what Kant and Mill would say about lying to protect a friend. i have to talk about it in class", right: (a) => /kant/i.test(a) && /mill/i.test(a) && /universal|categorical|duty/i.test(a) },
  { id: "bug", say: "why does this python print [1, 1, 1] and then [1, 1, 1, 1]?\n\ndef add(x, l=[]):\n    l.append(x)\n    return l\nadd(1); add(1)\nprint(add(1))\nprint(add(1))", right: (a) => /default/i.test(a) && /once|same list|shared|mutable/i.test(a) },
  { id: "disease", say: "a test is 95% sensitive and 90% specific and 2% of people have the disease. you test positive, whats the chance you have it", right: (a) => near(a, [0.162]) || /16(?:\.\d+)?\s*\\?%/.test(a) },
  { id: "crispr", say: "how does crispr cut dna, step by step, for a bio exam", right: (a) => /cas9/i.test(a) && /guide/i.test(a) && /PAM/.test(a) },
  { id: "supply", say: "if the government caps rent below the market price what happens, and why do economists argue about it", right: (a) => /shortage/i.test(a) },
];
const TALK: ChatMessage[] = ([
  ["i have a stats exam friday and im behind", "Okay, we can fix that. What does it cover?"], ["chapters 5 to 7, probability distributions sampling and confidence intervals", "Three big ideas then: how a variable behaves, how a sample mean behaves, and how to turn that into an interval. Which one feels worst?"],
  ["sampling distributions i dont get why the spread gets smaller", "Because averages cancel out the odd ones. One tall person moves a group of 4 a lot and a group of 100 hardly at all. The spread of the mean is $\\sigma/\\sqrt{n}$, so four times the sample gives half the spread."],
  ["ok that makes sense. so whats the standard error", "It is exactly that spread: the standard deviation of the sample mean. With $\\sigma = 12$ and $n = 36$ it is $12/6 = 2$."], ["and when do i use t", "When you don't know $\\sigma$ and use the sample's own $s$ instead. Then the interval is a little wider, most of all with small samples."],
  ["how much should i study each night", "It's Tuesday, so three nights: distributions tonight, sampling on Wednesday, intervals and a practice test on Thursday. About 90 minutes each."], ["ok lets do intervals now", "A 95% interval is the sample mean, plus and minus a margin: $\\bar{x} \\pm t^* \\cdot s/\\sqrt{n}$. You say: we are 95% confident that the true mean is in there."],
] as const).flatMap(([a, b]) => [{ role: "user" as const, content: a }, { role: "assistant" as const, content: b }]);
const NEXT: Ask[] = [
  { id: "follow-up 1", say: "ok give me one to try", right: (a) => /\d/.test(a) },
  { id: "follow-up 2", say: "mean 50, s = 10, n = 25. whats the 95% interval", right: (a) => /45\.8|45\.9/.test(a) && /54\.1/.test(a) },
  { id: "follow-up 3", say: "why isnt it just 1.96", right: (a) => /\bt\b|\$t|sigma|know/i.test(a) },
  { id: "follow-up 4", say: "thanks. remind me what 95% confident means again", right: (a) => /95/.test(a) },
];
async function chat(history: ChatMessage[], a: Ask): Promise<Done> {
  history.push({ role: "user", content: a.say });
  const t0 = Date.now();
  let first = 0;
  const r = await askMiloStream(history, () => void (first ||= Date.now()), true, undefined, undefined, true);
  if (!r.ok) return (history.pop(), no(r.text));
  history.push({ role: "assistant", content: r.text });
  return { ok: true, ...(a.right ? { right: a.right(r.text) ? 1 : 0, of: 1, wrong: a.right(r.text) ? [] : [a.id] } : {}), read: `Student: ${a.say}\nMilo (first words after ${((first - t0) / 1000).toFixed(1)} s): ${r.text}` };
}

// ---------- what he is given to make things from ----------
const VOICE = `Last semester I took a job at the front desk of my dorm, and honestly I thought it would be boring. It wasn't. You learn a lot about people when they've locked themselves out at 2 a.m. Some of them laugh about it. Some of them act like it's your fault, and you just have to smile and hand over the key.

What surprised me most was how much I started to notice. I could tell who had an exam by how they walked in. I don't think I would've picked that up in any class. It's a small thing, but it changed how I talk to my own friends when they're stressed.

I'm not saying everyone should work a desk job. It's not glamorous, and the pay's not great. But if you want to get better at reading a room, there's no faster way, and I'd do it again.`;
const DRAFT = `The implementation of later start times in American high schools has been demonstrated to produce measurable benefits with respect to student attendance. In one district, attendance rose by 4 percent in the first year (Rivera 12).

It is therefore evident that administrators should give serious consideration to the adoption of such policies. The primary objection concerns transportation costs, which are not insignificant in rural districts.

Nevertheless, the evidence suggests that the advantages outweigh the disadvantages. Students who obtain sufficient sleep are better positioned to participate in instruction, and teachers report fewer disruptions during morning classes.`;
const TOPIC = { forumId: 1, topicId: 2, forum: "Week 6", name: "Week 6: Conformity", prompt: "After reading Chapter 6, explain Asch's conformity experiment and describe a time you saw conformity in your own life. Your post must be at least 250 words. Then reply to two classmates' posts with at least 75 words each.", due: null, end: null, locked: false };
const POSTS = [
  { id: 11, parentId: null, userId: 5, who: "Maya R.", subject: "Conformity at work", text: "Asch showed that about a third of people went along with a clearly wrong answer when everyone else did. I saw this at my summer job when everyone skipped the safety checklist because the manager did, and nobody wanted to be the one to slow things down.", at: "" },
  { id: 12, parentId: null, userId: 6, who: "Chris T.", subject: "Group chats", text: "The line experiment made me think about group chats. When one person posts an opinion and five people agree fast, it feels weird to disagree even if you think they're wrong. I think social media makes Asch's findings even stronger now.", at: "" },
];
const BRIEF = "Assignment: Policy Brief\nInstructions:\nWrite a 1,500-word policy brief in APA on reducing food waste in college dining, using at least 5 scholarly sources. Sections: summary, background, options, recommendation.";
const PAPERS = ["why cities should bring back streetcars", "how sleep affects the memory of college students", "whether college athletes should be paid by their schools"];
const ctx = (course: string): MakeCtx => ({ name: "Jordan Example", school: "Example University", facts: "", course, files: [], talk: [], signal: new AbortController().signal, step: () => {} });

const figures = (t: string) => (t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []);
/** The numbers of the notes that aren't on the page as numbers of their own: the 12 in 2012 is no 12. (pure) */
export function notOn(notes: string, page: string): string[] {
  const there = new Set(figures(page).map(Number));
  return [...new Set(figures(notes))].filter((n) => n.length > 1 && !there.has(Number(n)));
}
/** Do the numbers in a source's notes stand on its page? What the notes say becomes the paper's facts. No AI: the page is opened. */
async function notesHold(found: Found[]): Promise<Record<string, string[]>> {
  const last = found.at(-1);
  if (!last) return {};
  const out: Record<string, string[]> = { "sources whose page was opened": [], "sources whose page wouldn't open": [], "sources with a number in the notes that isn't on the page (look at these)": [] };
  const [opened, shut, off] = Object.values(out);
  await Promise.all(last.sources.slice(0, 8).map(async (s) => {
    const name = `${String(s.title ?? "").slice(0, 60)} ${s.url ?? ""}`, p = await openPage(String(s.url ?? "")).catch(() => null);
    const words = p && !/pdf/i.test(p.type) ? pageText(Buffer.from(p.body).toString("utf8")) : "";
    if (words.length < 400) return void shut.push(name);
    opened.push(name);
    const gone = notOn(String(s.notes ?? ""), words);
    if (gone.length) off.push(`${name}: ${gone.slice(0, 6).join(", ")}`);
  }));
  return out;
}

/** `reading`: a real study guide of about 4,800 words. `found`: what the searches of this step handed over. */
export function steps(pics: Pics, reading: string, found: () => Promise<Found[]>): Step[] {
  const out: Step[] = [];
  const add = (part: string, job: string, usual: number, most: number, item: string, run: Step["run"], o: Partial<Step> = {}) => void out.push({ part, job, arm: TODAY, item, usual, most, run, ...o });

  // ---- 1. Watch Me Work ----
  for (const round of [1, 2]) for (const p of PAIRS) for (const bad of [true, false]) for (const small of [false, true]) {
    const name = `${p.id}${p.subtle ? " (subtle)" : ""}`;
    add("1 watch", "Watch Me Work, one look", small ? 0.01 : 0.015, small ? 0.022 : 0.02, `${name}, ${bad ? "one mistake" : "clean"}, round ${round}`, async () => {
      const s = pics.screen(p.id, bad), r = await watchCheck(s.b64, s.size);
      if (!r.ok) return no(r.text);
      const how = judge(r.data, bad, s.planted);
      return { ok: true, right: how === "right" ? 1 : 0, of: 1, marks: { missed: [], "wrong place": [], "false alarm": [], ...(how === "right" ? {} : { [how]: [name] }) }, wrong: how === "right" ? [] : [`${how}: ${name}`], ...(r.data.found_mistake ? { read: `${name}, ${bad ? "with a mistake" : "CLEAN"} (${r.data.confidence}): ${r.data.hint}` } : {}) };
    }, { arm: small ? "WATCH_SMALL" : TODAY, env: small ? { MILO_SAVE_WATCH_SMALL: "1" } : {}, sitting: small ? "watch small first" : "watch" });
  }

  // ---- 2. photos and the math check ----
  const lessons = new Map<string, TeachResult>();
  let sure = false; // (the small one's word was enough)
  onLog((src, ev, d) => { if (src === "mathcheck" && ev === "small") sure = d.sure === true; });
  for (const p of PROBLEMS) {
    add("2 photos", "Snap and Solve, the lesson", 0.02, 0.06, p.id, async () => {
      const s = pics.problem(p.id), r = await streamLesson(s.b64, s.size, "do", "", { snap: true }, () => {});
      if (!r.ok) return no(r.text);
      lessons.set(p.id, r.data);
      const ok = near(r.data.answer, p.right);
      return { ok: true, right: ok ? 1 : 0, of: 1, wrong: ok ? [] : [`${p.id}: ${r.data.answer}`], read: `${problemWords(p)}\n${r.data.steps.map((x) => x.write || x.say).join("\n")}\nAnswer: ${r.data.answer}` };
    });
    for (const planted of [false, true]) for (const small of [false, true]) add("2 photos", planted ? "Math check of a wrong answer" : "Math check of a lesson", 0.01, 0.03, p.id, async () => {
      const L = lessons.get(p.id), s = pics.problem(p.id);
      sure = false;
      // asked as main.ts asks it; no lesson there, or a wrong answer planted: a lesson of one line
      const own = !planted && L?.answer ? L : { topic: p.id, answer: planted ? p.wrong : p.good, steps: [{ say: "Here is the answer.", write: planted ? p.wrong : p.good }], problem_text: "" };
      const text = `${own.topic}. ${own.steps.map((x) => `${x.say} ${x.write}`).join(" ")}`;
      if (!isQuantitative(text, own.answer)) return no("not seen as math, so nothing is checked");
      const v = await checkMath(text, own.answer, s.b64, undefined, String(own.problem_text || p.text), { steps: own.steps }), really = planted ? false : near(own.answer, p.right);
      const how = checked(v.status, really);
      // nothing was checked (the AI was down, too slow, or couldn't): no price and no proof of anything
      if (how === "not checked") return { ...no(`not checked: ${v.why ?? "no reason given"}`), marks: { "not checked": [p.id] } };
      const ok = how === "right";
      return { ok: true, right: ok ? 1 : 0, of: 1, wrong: ok ? [] : [`${p.id}: ${v.status}${v.why ? ` (${v.why})` : ""}, he said ${own.answer}, the check got ${(v.computed ?? []).join(", ")}`], marks: { "not checked": [], "a wrong answer passed": !really && v.status === "match" ? [p.id] : [], ...(small ? { "the small model's word was enough": sure ? [p.id] : [] } : {}) } };
    }, small ? { arm: "MATH_SMALL", env: { MILO_SAVE_MATH_SMALL: "1" }, sitting: "check small" } : { sitting: "check" });
  }
  for (const p of PROBLEMS.filter((x) => ["triangle", "car-loan", "expected-value", "three-dice"].includes(x.id))) add("2 photos", "Photo in the chat", 0.02, 0.07, p.id, async () => {
    const file: KeptFile = { id: "p", title: "IMG_2041.jpg", kind: "picture", parts: [], pics: [`data:image/jpeg;base64,${pics.problem(p.id).b64}`], at: 0 };
    const r = await callClaude({ model: models.smart(), ...filesPrompt([file], [], "how do i do this one", "Jordan") }); // (as friendsIpc.ts sends it)
    if (!r.ok) return no(r.text);
    const text = r.data.map((b) => b.text ?? "").join("\n").trim(), ok = near(text, p.right);
    return { ok: true, right: ok ? 1 : 0, of: 1, wrong: ok ? [] : [p.id], read: `${problemWords(p)}\n${text}` };
  });

  // ---- 3. the chat ----
  for (const [job, list, usual, most] of [["Chat, an easy question", EASY, 0.003, 0.03], ["Chat, a hard question", HARD, 0.02, 0.07]] as const) for (const a of list) add("3 chat", job, usual, most, a.id, () => chat([], a), { sitting: "chat" });
  const talk = [...TALK];
  for (const a of NEXT) add("3 chat", "Chat, further on in a talk", 0.012, 0.07, a.id, () => chat(talk, a), { sitting: "talk" });

  // ---- 4. a whole homework ----
  const works = (part: string, o: Partial<Step>) => { for (const [id, name, of, runs] of HOMEWORK) for (const i of times(runs)) add(part, "A whole homework", 0.1, 0.4, `${name}, run ${i}`, () => homework(id, of), o); };
  works("4 homework", {});

  // ---- 5. a paper with sources ----
  for (const [i, topic] of PAPERS.entries()) for (const small of [false, true]) add("5 paper", "A 5 page paper with sources", small ? 0.27 : 0.35, 0.8, topic, async () => {
    const t0 = Date.now(), r = await makeThing({ what: "doc", kind: "research paper", text: `Write a 5 page research paper in ${i === 1 ? "APA" : "MLA"} format with at least 5 sources on ${topic}` }, ctx("English Composition 2"));
    if (!r.ok) return no(r.text);
    const secs = (Date.now() - t0) / 1000, d = r.made.data as Doc, n = docCount(d), cites = d.cites?.length ?? 0, marks = await notesHold(await found());
    return { ok: true, secs, ...checks({ [`1,100 to 1,700 words (${n})`]: n >= 1100 && n <= 1700, [`5 or more sources used (${cites})`]: cites >= 5, "nothing left out": !/MILO DIDN'T WRITE/.test(docWords(d)), "no citation without a source": !/\[CHECK/.test(docWords(d)) }), marks, read: `${docWords(d)}\n\nSources:\n${(d.cites ?? []).map((c) => JSON.stringify(c)).join("\n")}` };
  }, small ? { arm: "SEARCH_SMALL", env: { MILO_SAVE_SEARCH_SMALL: "1" } } : {});

  // ---- 6. studying ----
  const part = (i: number) => reading.slice(((i - 1) * reading.length) / 3, (i * reading.length) / 3);
  for (const i of times(3)) add("6 study", "Study set, 12 flashcards", 0.03, 0.09, `third ${i} of the reading`, async () => {
    const r = await makeStudySet("make me flashcards for my geology lab final", { mode: "cards", count: 12, weak: [], context: part(i) });
    return !r.ok ? no(r.text) : { ok: true, ...checks({ "12 cards": r.data.items.length === 12, "every one has an answer": r.data.items.every((x) => !!x.answer?.trim()) }), read: r.data.items.map((x) => `${x.prompt} -> ${x.answer}`).join("\n") };
  });
  for (const i of times(3)) add("6 study", "Practice exam, 10 questions", 0.04, 0.08, `third ${i} of the reading`, async () => {
    const r = await makeExam("Geology", "lab final", "Lab final on Monday", 10, { material: part(i), className: "Understanding the Earth" });
    return !r.ok ? no(r.text) : { ok: true, ...checks({ "10 questions": r.data.questions?.length === 10, "4 choices, one of them right": (r.data.questions ?? []).every((q) => q.choices?.length === 4 && q.correct >= 0 && q.correct <= 3) }), read: (r.data.questions ?? []).map((q) => `${q.q}\n${q.choices.map((c, k) => `  ${k === q.correct ? "*" : " "} ${c}`).join("\n")}\n  ${q.explain}`).join("\n") };
  });
  for (const i of times(3)) add("6 study", "Class study guide", 0.05, 0.1, `run ${i}`, async () => {
    const r = await writeClassGuide({ className: "Understanding the Earth", exam: { name: "Lab final", date: null, unitWord: "Lab", units: [1, 2, 3, 4, 5, 6, 7, 8, 9], from: "calendar" }, covers: "Labs 1 to 9", fromClass: true, material: { files: [{ name: "Lab handouts", text: reading }], pdfs: [], syllabus: "", homework: ["Lab 3 worksheet"], notes: [] } });
    return !r.ok ? no(r.text) : { ok: true, ...checks({ "5 or more topics": r.sections.length >= 5, "each one says something": r.sections.every((s) => s.points?.length >= 2) }), read: r.sections.map((s) => `${s.topic}\n${s.points.map((x) => `  - ${x}`).join("\n")}`).join("\n") };
  });
  for (const i of times(3)) add("6 study", "Notes from a reading, 4,800 words", 0.06, 0.14, `run ${i}`, async () => {
    const r = await readThis({ text: reading, name: "Lab guide" }, "read this and make me notes");
    return !r.ok ? no(r.text) : { ok: true, ...checks({ "10 or more cards": r.cards >= 10, "a quiz of 8": r.quiz.length === 8, "key terms": r.terms > 0 }), read: `${r.title}\n${r.summary}\n${r.quiz.map((q) => `${q.q} -> ${q.choices[q.correct]}`).join("\n")}` };
  }, { env: { MILO_SAVE_REUSE: "0" } }); // (the same pages a second time cost nothing: here each run is a first time)

  // ---- 7. making and changing things ----
  let deck: Deck | null = null, sheet: SheetData | null = null;
  const made = (kind: "slides" | "doc" | "sheet", what: string, text: string, course: string, judged: (x: never) => Record<string, boolean>, words: (x: never) => string) => async (): Promise<Done> => {
    const r = await makeThing({ what: kind, kind: what, text }, ctx(course));
    if (!r.ok) return no(r.text);
    const d = r.made.data as never;
    if (kind === "slides") deck = d;
    if (kind === "sheet") sheet = d;
    return { ok: true, ...checks(judged(d)), read: `${words(d)}\n(he says: ${r.say})` };
  };
  for (const topic of ["how volcanoes changed the climate", "the rise and fall of Blockbuster"]) add("7 making", "Slide deck, 8 slides with sources", 0.25, 0.6, topic, made("slides", "presentation", `Make me an 8 slide presentation about ${topic}`, "Understanding the Earth", (d: Deck) => ({ "8 slides and the sources": d.slides.filter((s) => s.kind !== "sources").length === 8, "a sources slide": d.slides.some((s) => s.kind === "sources"), "words to say on each": d.slides.filter((s) => s.kind !== "sources").every((s) => (s.notes?.length ?? 0) > 40) }), deckWords as never));
  for (const [what, text] of [["lab report", "Write a lab report on measuring g with a pendulum. Length 0.80 m, 20 swings took 35.9 s."], ["resume", "Make me a resume for a summer internship in accounting. I was a cashier at a grocery store for 2 years and I am treasurer of the chess club."], ["handout", "Make a one page handout that explains supply and demand to high school students"]]) add("7 making", "Document", 0.06, 0.16, what, made("doc", what, text, "", (d: Doc) => ({ "it is all there": d.blocks.length >= 5 && docCount(d) > 90 }), docWords as never));
  for (const [what, text] of [["budget", "Make me a monthly budget spreadsheet: rent 750, food 300, gas 90, phone 45, and I earn 1400"], ["grades", "Make a spreadsheet that works out my weighted grade: homework 20%, two midterms 25% each, final 30%"]]) add("7 making", "Spreadsheet", 0.04, 0.13, what, made("sheet", "spreadsheet", text, "", (d: SheetData) => ({ "sums are formulas": Object.keys(d.f ?? {}).length > 0 }), (d: SheetData) => JSON.stringify({ columns: d.columns, rows: d.rows, formulas: d.f })));
  const essay = () => docFromWords("Paying the Players: Why NIL Is Good for College Sports", paperText.split("\n\n").slice(2, -5).join("\n\n"), { kind: "essay", look: "MLA", head: ["Jordan Example"] })!;
  const grammar = planted.filter((p) => ["agreement", "their-1", "their-2"].includes(p.id));
  const changed = (app: "doc" | "slides" | "sheet", now: () => unknown, ask: string, judged: (after: never) => Record<string, boolean>, words: (x: never) => string) => async (): Promise<Done> => {
    const it = now();
    if (!it) return no("there was nothing to change: making it failed");
    const r = await changeThing(app, it, ask, ctx("English Composition 2"));
    if (!r.ok || !("made" in r)) return no(r.ok ? r.answer : r.text);
    return { ok: true, ...checks(judged(r.made.data as never)), read: `Asked: ${ask}\n${words(r.made.data as never)}\n(he says: ${r.say})` };
  };
  add("7 making", "Edit", 0.03, 0.2, "essay: fix the grammar", changed("doc", essay, "fix the grammar", (d: Doc) => ({ ...Object.fromEntries(grammar.map((p) => [`fixed "${p.where}"`, !docWords(d).includes(p.where)])), "kept every number": ["$142 million", "$480", "62 percent"].every((n) => docWords(d).includes(n)) }), docWords as never));
  add("7 making", "Edit", 0.04, 0.2, "essay: a quarter shorter", changed("doc", essay, "make it about a quarter shorter", (d: Doc) => ({ "15% to 40% shorter": docCount(d) < docCount(essay()) * 0.85 && docCount(d) > docCount(essay()) * 0.6 }), docWords as never));
  add("7 making", "Edit", 0.03, 0.2, "slides: one more slide", changed("slides", () => deck, "add a slide near the end about what people argue about", (d: Deck) => ({ "one more slide": d.slides.length === (deck?.slides.length ?? 0) + 1 }), deckWords as never));
  add("7 making", "Edit", 0.03, 0.15, "sheet: a new row", changed("sheet", () => sheet, "add a row for quizzes worth 0 percent for now", (d: SheetData) => ({ "one more row": d.rows.length === (sheet?.rows.length ?? 0) + 1, "still formulas": Object.keys(d.f ?? {}).length > 0 }), (d: SheetData) => JSON.stringify({ columns: d.columns, rows: d.rows, formulas: d.f })));
  const own = async (a: Record<string, unknown>) => door()("milo:own-voice", a);
  add("7 making", "Write Like Me, learning a voice", 0.02, 0.08, "one paper", async () => {
    registerOwnVoice(() => true);
    voice.add("paper", "Dorm desk", VOICE);
    const r = (await own({ do: "learn" })) as { ok: boolean; text?: string; state?: { card: string[] } };
    return r.ok ? { ok: true, ...checks({ "a card of how they write": (r.state?.card.length ?? 0) >= 3 }), read: r.state!.card.join("\n") } : no(String(r.text));
  });
  for (const i of times(3)) add("7 making", "Write Like Me, a rewrite", 0.03, 0.16, `run ${i}`, async () => {
    const r = (await own({ do: "rewrite", text: DRAFT })) as Rewrite;
    return r.ok ? { ok: true, ...checks({ "changed something": r.changes.length > 0, "none broke a rule": r.kept === 0 }), read: r.changes.map((c) => `Before: ${c.before}\nAfter: ${c.after}`).join("\n") } : no(r.text);
  });
  for (const i of times(3)) add("7 making", "Discussion post and 2 replies", 0.03, 0.08, `run ${i}`, async () => {
    const d = await draftDiscussion({ course: "Intro to Psychology", topic: TOPIC, posts: POSTS, me: 99, voice: ["honestly i didnt expect the reading to be this interesting but it was"], ask: "do my discussion post for psych" });
    return "error" in d ? no(d.error) : { ok: true, ...checks({ "250 words or more": countWords(d.body) >= 250, "2 replies of 75 words": d.replies.length === 2 && d.replies.every((r) => countWords(r.body) >= 75) }), read: `${d.body}\n\n${d.replies.map((r) => `To ${r.to}: ${r.body}`).join("\n\n")}` };
  });
  for (const q of ["What do courts say about schools searching a student's phone?", "Does a four day school week help or hurt students?"]) add("7 making", "Research report", 0.25, 0.6, q, async () => {
    const t0 = Date.now(), r = await runReport(q, "", () => {}, new AbortController().signal);
    if (!r || "error" in r) return no(r ? r.error : "stopped");
    return { ok: true, secs: (Date.now() - t0) / 1000, ...checks({ [`4 or more sources (${r.sources.length})`]: r.sources.length >= 4, [`2 or more pages really read (${r.opened})`]: r.opened >= 2 }), marks: await notesHold(await found()), read: `${r.title}\n${r.lead}\n${r.body}\n${r.sources.map((s) => `[${s.n}] ${s.title} ${s.url}`).join("\n")}` };
  });
  let dbs: [number, number][] = []; // what each search found: OpenAlex, Crossref
  onLog((src, ev, d) => { if (src === "research" && ev === "search") dbs.push([Number(d.openalex) || 0, Number(d.crossref) || 0]); });
  add("7 making", "Do it for me: a 1,500 word brief in a Google Doc", 0.45, 1.2, "policy brief", async () => {
    dbs = [];
    const spec = await buildSpec(BRIEF);
    if (!spec) return no(`no spec (${lastSpecError})`);
    const r = await writeToSpec(BRIEF, spec, {}, { live: liveDoc(fakeDocs().io), onProgress: () => {}, makeDoc: async () => ({ url: "doc://test" }) });
    return { ok: true, ...checks({ [`1,350 words or more (${r.words})`]: r.words >= 1350, [`5 or more sources (${r.sources})`]: r.sources >= 5, "no citation without a source": !r.unknownCites }), marks: { [`research without our own server, ${dbs.length} searches: ${dbs.reduce((n, x) => n + x[0], 0)} articles from OpenAlex, ${dbs.reduce((n, x) => n + x[1], 0)} from Crossref${dbs.some((x) => x[0] + x[1]) ? "" : ". NO ARTICLES AT ALL, so this is the price of a brief without sources"}. Searches that found nothing`]: dbs.filter((x) => !(x[0] + x[1])).map(() => "both empty") }, read: r.texts.join("\n\n") };
  });

  // ---- 8. thinking less ----
  works("8 thinking less", { arm: "THINK_HOMEWORK", env: { MILO_SAVE_THINK_HOMEWORK: "1" } });
  return out;
}

/** The app's own door by its name (evals/measure/electron.ts keeps them). */
let find: () => Map<string, (e: unknown, ...a: unknown[]) => unknown> = () => new Map();
export const useDoors = (m: Map<string, (e: unknown, ...a: unknown[]) => unknown>) => void (find = () => m);
const door = () => async (name: string, a: unknown) => {
  const f = find().get(name);
  if (!f) throw new Error(`${name} has no door here`);
  return f({}, a);
};
