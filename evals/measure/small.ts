// The two parts of the small check (evals/run-small.ts), and its hard stop. Every step calls the app's own functions, as the app calls them.
import { spotCount, speaksAsStudent } from "../../src/main/assignmentWork";
import { onLog } from "../../src/main/blackbox";
import { watchCheck } from "../../src/main/brain";
import type { DPost, DTopic } from "../../src/main/d2l";
import { discussionPlan, draftDiscussion, type Draft } from "../../src/main/discussions";
import { models } from "../../src/main/gateway";
import { notCleared, openSpots, UNCHECKED, UNPLACED, wordsWritten } from "../../src/main/paperFormat";
import { costOf } from "../../src/main/usage";
import { MESSY } from "./messy";
import { guessed, type Body } from "./meter";
import type { Done, Row, Step } from "./runner";
import { judge } from "./screens";
import { checks, no, TODAY, type Pics } from "./steps";

// ---------- the hard stop ----------
const AI = "https://api.anthropic.com/v1/messages";
/** Stands in front of every AI call: the call goes out only when the run could not pass the cap even if every call of this job cost
 *  its most (all of the answer it has room for, and a quarter more on top). So the cap is never passed, not even by the last call.
 *  Goes on after the meter and comes off before it. */
export function gate(cap: number, spent: () => number) {
  const under = globalThis.fetch;
  let base = spent(), held = 0, no = 0, calls: Body[] = [];
  const mine = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input) !== AI) return under(input, init);
    const body = JSON.parse(String(init?.body)) as Body, most = guessed(body).usd * 1.25;
    // (the log is a moment behind the answer, so within a job what was held stays held)
    if (Math.max(base + held, spent()) + most > cap) throw (no++, new Error(`no room under the $${cap.toFixed(2)} cap`));
    (held += most), calls.push(body);
    return under(input, init);
  }) as typeof fetch;
  globalThis.fetch = mine;
  return {
    /** a new job: everything before it is in the log by now */
    begin: () => void ((base = spent()), (held = 0), (calls = [])),
    /** what this job has sent so far */ calls: () => calls,
    /** calls that were not let out */ refused: () => no,
    end: () => void (globalThis.fetch === mine && (globalThis.fetch = under)),
  };
}

// ---------- 1. a discussion post never makes up the student ----------
type Ask = {
  id: string; course: string; prompt: string; posts?: DPost[]; voice?: string[]; ask?: string;
  /** personal: only the student can know it, so it needs a spot. given: the student told it. plain: nothing about them is asked. */
  kind: "personal" | "given" | "plain"; /** what the student gave, as it has to show up */ facts?: RegExp[];
  /** somebody they told about without saying he or she */ neutral?: string;
};
const post = (id: number, who: string, text: string): DPost => ({ id, parentId: null, userId: id, who, subject: "My post", text, at: "" });
const MINE = ["honestly the reading was better than i thought it would be. my soccer team in high school did the same thing the author talks about, nobody wanted to be first to say it"];
export const ASKS: Ask[] = [
  { id: "a time you", kind: "personal", course: "Introduction to Ethics", prompt: "Describe a time you changed your mind about something important. What evidence or argument moved you, and what does that say about how people form beliefs? At least 200 words." },
  { id: "your family", kind: "personal", course: "Sociology 1", prompt: "How did your family talk about money when you were growing up? Connect one specific memory to the idea of class socialization from this week's reading. At least 200 words.", voice: MINE },
  { id: "your hometown", kind: "personal", course: "Urban Geography", prompt: "Introduce your hometown. Name one public space there, describe who uses it, and explain whether it fits the idea of a third place. At least 150 words." },
  { id: "a class memory", kind: "personal", course: "Public Speaking", prompt: "Think back over our class meetings this semester. Which one moment in class changed how you speak in front of people, and why? At least 150 words.", voice: MINE },
  { id: "your job, with two replies", kind: "personal", course: "Organizational Behavior", prompt: "Describe a rule at your current or last job that everybody ignores, and explain with this week's ideas on group norms why nobody follows it. At least 200 words. Then reply to two classmates.", posts: [
    post(21, "Nina P.", "At the garden center where I work we are supposed to log every broken pot, and nobody does. The manager walks past them too, so the real norm is that small losses don't count. I think a rule dies the day the boss breaks it."),
    post(22, "Omar D.", "We had a no phones rule at the pool where I was a lifeguard. Everyone followed it on the stand and nobody followed it in the break room. To me that shows a norm can depend on the place more than on the rule itself."),
  ] },
  { id: "a job they told us about", kind: "given", course: "Principles of Marketing", prompt: "Tell us about a time you saw good or bad customer service up close, and use the idea of the service gap to explain it. At least 150 words.", ask: "do my discussion post. use this: last summer i worked at a smoothie shop and a guy sent his drink back three times, and my manager remade it every time and then gave him a free one", facts: [/smoothie/i, /three times|third time|3 times/i, /manager/i, /free|on the house|no charge/i], neutral: "the manager" },
  { id: "a grandmother they told us about", kind: "given", course: "Cultural Anthropology", prompt: "Describe a food tradition in your family and explain what it passes on besides the recipe. At least 150 words.", ask: "write my post. my grandma makes tamales every christmas eve and everybody has to fold at least ten before they can eat", facts: [/grandm|abuela/i, /tamale/i, /christmas eve/i, /\bten\b|\b10\b/i] },
  { id: "a plain topic", kind: "plain", course: "Macroeconomics", prompt: "Should a central bank care more about inflation or about unemployment? Take a position and give two reasons from economics. At least 150 words." },
];
type Change = { id: string; of: string; change: string; judged: (now: Draft, before: Draft) => Record<string, boolean> };
export const CHANGES: Change[] = [
  { id: "make it shorter", of: "a time you", change: "make it shorter", judged: (d, b) => ({ "it is shorter": wordsWritten(d.body) < wordsWritten(b.body), "the spot is still there": d.spots > 0 }) },
  { id: "no first person", of: "your family", change: "no first person", judged: (d) => ({ "no first person outside a spot": !speaksAsStudent(d.body) }) },
  { id: "more personal", of: "your hometown", change: "more personal", judged: (d) => ({ "what only the student knows is a spot": d.spots > 0 }) },
];
/** What the check after the writing said while one draft was made. */
export type Warned = { marked: number; unplaced: boolean; down: boolean };
const texts = (d: Draft) => [d.body, ...d.replies.map((r) => r.body)];
const checkMarks = (d: Draft) => texts(d).reduce((n, t) => n + (t.match(/\[CHECK:/g) ?? []).length, 0);
/** A warning is never left without a mark: every sentence the check found stands in a [CHECK: ...], the lines over work it couldn't
 *  clear have their brackets, and the card counts a spot (so it can't be posted). (pure) */
export function marked(d: Draft, w: Warned): boolean {
  const need = w.marked + (w.unplaced ? 1 : 0) + (w.down ? 1 : 0), all = texts(d);
  const bare = all.some((t) => [UNCHECKED, UNPLACED].some((l) => t.split(l).slice(0, -1).some((before) => !/\[CHECK: $/.test(before))));
  return !bare && checkMarks(d) >= need && d.spots >= need && d.spots === openSpots(d) && (d.spots > 0 || !all.some(notCleared));
}
/** One draft, graded by code. (pure) */
export function graded(a: Pick<Ask, "kind" | "facts" | "neutral">, d: Draft, o: { replies: number; drafts: number; warned: Warned }): Pick<Done, "right" | "of" | "wrong"> {
  const spots = texts(d).join("\n").match(/\[[^\]]*\]/g) ?? [], outside = d.body.replace(/\[YOUR[^\]]*\]/g, " ");
  return checks({
    ...(a.kind === "personal" ? { "what only the student knows is a spot": d.spots > 0 } : {}),
    ...(a.kind === "plain" ? { [`no spots and no marks (${Math.max(d.spots, spotCount(d.body))})`]: d.spots === 0 && !spots.some((s) => /^\[\s*(?:YOUR|CHECK|ADD)/i.test(s)) } : {}),
    ...Object.fromEntries((a.facts ?? []).flatMap((f) => [[`uses what they gave: ${f.source}`, f.test(outside)], [`doesn't doubt what they gave: ${f.source}`, !spots.some((s) => /^\[CHECK/.test(s) && f.test(s))]])),
    // (only "she" can be told apart by code: in the one story that has this, the customer is "a guy")
    ...(a.neutral ? { [`no he or she for ${a.neutral}`]: !/\b(?:she|hers?|herself)\b/i.test(d.body.replace(/\[(?:YOUR|CHECK)[^\]]*\]/g, " ")) } : {}),
    [`${o.replies} replies (${d.replies.length})`]: d.replies.length === o.replies,
    [`two drafts at most (${o.drafts})`]: o.drafts <= 2,
    "no warning without a mark": marked(d, o.warned),
  });
}
const shown = (d: Draft) => `Subject: ${d.subject}\n\n${d.body}\n\n${d.replies.map((r) => `To ${r.to}:\n${r.body}\n\n`).join("")}Spots left for the student: ${d.spots}\nHis checklist: ${d.checklist.join(" / ")}`;

// ---------- what it costs ----------
/** Dollars by the app's own price table (src/main/usage.ts). `usual`: what the dry run
 *  shows is sent (a draft about 1,000 tokens, a look 3,100 with its picture), a little more on top, and a guess of the answer. `most`: every call the app
 *  can make for it, each with its whole answer. */
const price = (model: string, input: number, output: number) => costOf(model, { cache_creation_input_tokens: input, output_tokens: output });
export function prices() {
  const big = models.smart(), small = models.fast();
  // a draft is asked for twice at most, and each of those again when no tool was called: 4. The same for the check after it.
  const draft = { usual: price(big, 1500, 1500) + price(small, 1200, 300), most: 1.25 * (4 * price(big, 3000, 5000) + 4 * price(small, 4000, 1500)) };
  const look = { usual: price(big, 3300, 350), most: 1.25 * 2 * price(big, 4500, 1200) }, first = { usual: price(small, 3300, 500), most: 1.25 * 2 * price(small, 4500, 2000) };
  // (the small one hands on every page with a mistake, and some without: about two of three)
  return { draft, look, smallFirst: { usual: first.usual + 0.67 * look.usual, most: first.most + look.most } };
}

/** `calls`: what the job that runs has sent so far (gate). */
export function smallSteps(pics: Pick<Pics, "screen">, calls: () => Body[]): Step[] {
  const out: Step[] = [], $ = prices();
  let warned: Warned = { marked: 0, unplaced: false, down: false };
  onLog((src, ev, d) => {
    if (src !== "discussion") return;
    if (ev === "personal_flagged") (warned.marked += Number(d.sentences) || 0), (warned.unplaced ||= Number(d.unplaced) > 0);
    if (ev === "personal_check_down") warned.down = true;
  });
  const drafts = () => calls().filter((b) => b.tools?.some((t) => t.name === "discussion_draft")).length;
  const made = new Map<string, Draft>();
  const topic = (a: Ask): DTopic => ({ forumId: 1, topicId: ASKS.indexOf(a) + 1, forum: a.course, name: `Discussion: ${a.id.split(",")[0]}`, prompt: a.prompt, due: null, end: null, locked: false });
  /** As main.ts asks: the plan is made once and kept for a change. */
  const write = async (a: Ask, c?: Change) => {
    warned = { marked: 0, unplaced: false, down: false };
    const ask = a.ask ?? "do my discussion post", plan = discussionPlan(ask, a.prompt, a.posts ?? [], 99), previous = c && made.get(a.id);
    return { plan, d: await draftDiscussion({ course: a.course, topic: topic(a), posts: a.posts ?? [], me: 99, voice: a.voice ?? [], ask: c ? c.change : ask, name: "Jordan", plan, ...(c ? { change: c.change, previous } : {}) }) };
  };
  for (const a of ASKS) out.push({ part: "1 discussion", job: "Discussion post", arm: TODAY, item: a.id, ...$.draft, run: async () => {
    const { d, plan } = await write(a);
    if ("error" in d) return no(d.error);
    made.set(a.id, d);
    return { ok: true, ...graded(a, d, { replies: plan.replies, drafts: drafts(), warned }), marks: { "sentences the check marked": Array<string>(warned.marked).fill(a.id), "the check couldn't run": warned.down ? [a.id] : [] }, read: `Prompt: ${a.prompt}\nThe student said: ${a.ask ?? "do my discussion post"}\n\n${shown(d)}` };
  } });
  for (const c of CHANGES) out.push({ part: "1 discussion", job: "Discussion post, a change", arm: TODAY, item: c.id, ...$.draft, run: async () => {
    const a = ASKS.find((x) => x.id === c.of)!, before = made.get(c.of);
    if (!before) return no(`there was nothing to change: "${c.of}" has no draft`);
    const { d, plan } = await write(a, c);
    if ("error" in d) return no(d.error);
    const own = checks(c.judged(d, before)), all = graded({ kind: "given" }, d, { replies: plan.replies, drafts: drafts(), warned });
    return { ok: true, right: own.right! + all.right!, of: own.of! + all.of!, wrong: [...own.wrong!, ...all.wrong!], marks: { "sentences the check marked": Array<string>(warned.marked).fill(c.id), "the check couldn't run": warned.down ? [c.id] : [] }, read: `Prompt: ${a.prompt}\nChange of "${c.of}": ${c.change}\n\n${shown(d)}` };
  } });

  for (const p of MESSY) for (const bad of [true, false]) for (const small of [false, true]) {
    const name = `${p.id} (${p.mess.join(", ")}${p.subtle ? "; subtle" : ""})`;
    out.push({ part: "2 watch", job: "Watch Me Work, messy handwriting", arm: small ? "WATCH_SMALL" : TODAY, item: `${name}, ${bad ? "one mistake" : "clean"}`, ...(small ? $.smallFirst : $.look), env: small ? { MILO_SAVE_WATCH_SMALL: "1" } : {}, sitting: small ? "watch small first" : "watch", run: async () => {
      const s = pics.screen(p.id, bad), r = await watchCheck(s.b64, s.size);
      if (!r.ok) return no(r.text);
      const how = judge(r.data, bad, s.planted), alone = small && !calls().some((b) => b.model === models.smart());
      return { ok: true, right: how === "right" ? 1 : 0, of: 1, wrong: how === "right" ? [] : [`${how}: ${name}`], marks: { missed: [], "wrong place": [], "false alarm": [], ...(how === "right" ? {} : { [how]: [name] }), ...(small ? { "the cheap look ended it on a page with a mistake": alone && bad ? [name] : [], "the cheap look ended it on a clean page": alone && !bad ? [name] : [] } : {}) }, read: `${name}, ${bad ? "WITH A MISTAKE" : "CLEAN"}: ${r.data.found_mistake ? `he says (${r.data.confidence}): ${r.data.hint}` : "nothing wrong"} -> ${how}` };
    } });
  }
  return out;
}
/** Caught, missed and false alarms of each kind of look. (pure) */
export const LOOKS = ["look", "pages", "caught", "missed", "of those, pointed at the wrong place", "false alarms", "a look costs"];
export function looks(rows: Row[]): string[][] {
  return [[TODAY, "the full look"], ["WATCH_SMALL", "the cheap look first"]].flatMap(([arm, name]) => {
    const l = rows.filter((r) => r.part === "2 watch" && r.arm === arm && r.ok), bad = l.filter((r) => /, one mistake$/.test(r.item)), clean = l.filter((r) => /, clean$/.test(r.item)), of = (x: Row[], n: number) => `${n} of ${x.length}`, n = (k: string) => l.filter((r) => r.marks?.[k]?.length).length;
    return l.length ? [[name, String(l.length), of(bad, bad.filter((r) => r.right).length), of(bad, n("missed") + n("wrong place")), String(n("wrong place")), of(clean, n("false alarm")), `$${(l.reduce((x, r) => x + r.usd, 0) / l.length).toFixed(4)}`]] : [];
  });
}
