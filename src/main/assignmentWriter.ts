// Writes an assignment to its spec (assignmentSpec.ts), into a Google Doc the student watches fill in:
// every part, at its length and structure, with its own peer-reviewed sources when required, the student's
// real experiences where the work needs them (marked spots for them to fill when they skipped a question:
// never invented), then the reference list and a check against every requirement.

import { callClaude, callTool, persona } from "./brain";
import { log as bb } from "./blackbox";
import { citeLine, split, type Source as Cite } from "./citations";
import { models } from "./gateway";
import { docsBatch, docsNew } from "./google";
import { countWords, docRequests, mlaDate, type Para } from "./paperFormat";
import { getProfile } from "./profile";
import { scholarly } from "./writing";
import { checkCitations } from "./citeCheck";
import { repairCitations, whoOf, type Checker } from "./citeRepair";
import { CHECK_MS, COULDNT, settle, within } from "./verify";
import { complianceOf, wordsToWrite, type Answers, type Spec, type Written } from "./assignmentSpec";
import type { PaperProgress } from "./paper";
import { skeletonOf, type LiveDoc } from "./liveDoc";
import { asksOwnProcess, foldedNote, forPart, isNoteQuestion, leaveOwnForStudent, madeUpOwn, needsSources, noteQuestion, noteSpot, ownWork, processSpot, withoutNoteSpot } from "./noMadeUp";
import { processChecks, unhighlightProcess } from "./researchProcess";

type Part = { heading: string; goal: string; words: number; components: string[]; searches: string[]; sources: number; experience: boolean };
type Src = Cite & { notes: string };

const FINAL_TOOL = {
  name: "final_parts",
  description: "The parts to write, with the student's choices filled in.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string" },
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            heading: { type: "string", description: "The real heading (with the chosen topic, e.g. 'Topic 1 (OB): Motivation')." },
            goal: { type: "string" },
            searches: { type: "array", items: { type: "string" }, description: "2 or 3 short scholarly-database searches for this part's research (3 to 6 words each)." },
          },
          required: ["heading", "goal", "searches"],
        },
      },
    },
    required: ["title", "parts"],
  },
};

/** The student's answers as plain lines for the writer. (pure) */
export function answersText(spec: Spec, a: Answers): string {
  const lines: string[] = [];
  for (const c of spec.choices) {
    const v = a[c.id];
    const picked = Array.isArray(v) ? v : v ? [v] : [];
    if (picked.length) lines.push(`${c.question}: ${picked.join("; ")}`);
  }
  for (const q of spec.questions) {
    const v = a[q.id];
    const t = answerText(v);
    if (t) lines.push(`[${q.part}] ${q.question}\n${t}`);
  }
  return lines.join("\n\n");
}
/** Answers that say nothing: "idk", "n/a", "none", "skip", or only punctuation. (pure) */
const JUNK_ANSWERS = new Set(["idk", "i dont know", "i do not know", "dont know", "dunno", "n/a", "na", "none", "no", "skip", "nope"]);
export function isRealAnswer(v: unknown): boolean {
  const t = String(v ?? "").trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return false; // empty, or only punctuation and spaces
  const k = t.toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/'/g, "").replace(/[^\p{L}\p{N}/ ]+/gu, " ").replace(/\s+/g, " ").trim();
  return !JUNK_ANSWERS.has(k);
}
/** One answer as text, with the junk parts of a list taken out. (pure) */
function answerText(v: unknown): string {
  return (Array.isArray(v) ? v.filter(isRealAnswer).map((x) => String(x).trim()).join("; ") : isRealAnswer(v) ? String(v).trim() : "").trim();
}
/** True when `label` has a run of digits equal to `n` (a whole number, not part of a longer one). (pure) */
function hasNumber(label: string, n: number): boolean {
  return (label.match(/\d+/g) ?? []).some((d) => Number(d) === n);
}
/** The questions that belong to this part. (pure) */
function questionsFor(spec: Spec, heading: string, i: number) {
  // how they worked: only an answer about that, never a story they told for another part
  const own = spec.parts[i];
  if (own && asksOwnProcess(own)) return spec.questions.filter((q) => forPart(q, own));
  const h = heading.toLowerCase();
  return spec.questions.filter((q) => {
    if (isNoteQuestion(q) && !(own && forPart(q, own))) return false; // how they worked on another part
    const p = q.part.toLowerCase();
    return p === "all" || h.includes(p) || p.includes(h) || hasNumber(p, i + 1) || (spec.parts[i] && p.includes(spec.parts[i].heading.toLowerCase()));
  });
}
/** What the student told Milo that belongs in this part. (pure) */
export function experienceFor(spec: Spec, a: Answers, heading: string, i: number): string {
  return questionsFor(spec, heading, i)
    .map((q) => answerText(a[q.id]))
    .filter(Boolean)
    .join("\n\n");
}
/** Milo's side of a part that also asks how the student worked: what they said about that (if anything), what they
 *  said about the rest, and the part as the writer and the self-check see it. Null for every other part. (pure) */
function foldedPart(spec: Spec, a: Answers, p: Part, i: number) {
  const own = spec.parts[i];
  const fold = own && foldedNote(own);
  if (!fold) return null;
  const qs = questionsFor(spec, p.heading, i);
  const text = (of: typeof qs) => of.map((q) => answerText(a[q.id])).filter(Boolean).join("\n\n");
  const rest = qs.filter((q) => !noteQuestion(q, own));
  const how = text(qs.filter((q) => noteQuestion(q, own)));
  // the plan can reword a goal: split its own words when that's sure, else keep them whole
  const now = foldedNote(p) ?? fold;
  const part: Part = how
    ? { ...p, experience: true }
    : { ...p, components: now.components, goal: `${(now.content || p.goal).replace(/[.\s]*$/, "")}. (The student writes this themselves, it is left out on purpose: "${fold.note}". Write nothing about it and no placeholder for it.)` };
  return { note: fold.note, how, said: text(rest), full: rest.length > 0 && rest.every((q) => answerText(a[q.id]) !== ""), part };
}
/** True when the part has at least one question and every one of them has a real answer. (pure) */
export function fullyAnswered(spec: Spec, a: Answers, heading: string, i: number): boolean {
  const qs = questionsFor(spec, heading, i);
  return qs.length > 0 && qs.every((q) => answerText(a[q.id]) !== "");
}
/** "Smith", "Smith & Lee", "Smith et al." with the year, for in-text citations. (pure) */
export function citeAs(s: Pick<Cite, "authors" | "year">, style: "APA" | "MLA"): string {
  const a = s.authors.map((n) => split(n).last);
  const who = a.length === 0 ? "Anonymous" : a.length === 1 ? a[0] : a.length === 2 ? `${a[0]} ${style === "APA" ? "&" : "and"} ${a[1]}` : `${a[0]} et al.`;
  return style === "APA" ? `(${who}, ${s.year ?? "n.d."})` : `(${who})`;
}

async function finalParts(brief: string, spec: Spec, answers: Answers): Promise<{ title: string; parts: Part[] }> {
  const r = await callTool<{ title: string; parts: { heading: string; goal: string; searches: string[] }[] }>(
    {
      model: models.smart(),
      max_tokens: 3000,
      system: `${persona()}\nYou finalize the parts of a college assignment. Keep exactly the parts given, in order (same count). Fill in the student's choices (e.g. which topic each entry covers). If they didn't choose, pick sensible options from the listed ones: every part a clearly different topic, never two that overlap (e.g. not "competitive advantage" and "resource-based view" both).`,
      tools: [FINAL_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `Assignment:\n${brief.slice(0, 12000)}\n\nParts:\n${spec.parts.map((p, i) => `${i + 1}. ${p.heading}: ${p.goal}`).join("\n")}\n\nChoices to fill:\n${spec.choices.map((c) => `- ${c.question} (pick ${c.pick}) from: ${c.options.join("; ")}`).join("\n") || "(none)"}\n\nThe student said:\n${answersText(spec, answers) || "(nothing)"}` }],
    },
    FINAL_TOOL.name
  ).catch(() => null);
  const got = r?.ok ? r.data.parts ?? [] : [];
  return {
    title: (r?.ok && r.data.title) || spec.title,
    parts: spec.parts.map((p, i) => ({ ...p, heading: got[i]?.heading || p.heading, goal: got[i]?.goal || p.goal, searches: (got[i]?.searches ?? []).filter(Boolean).slice(0, 3).concat(p.heading).slice(0, 3) })),
  };
}

/** Peer-reviewed sources for one part, never reusing another part's (the assignment counts distinct sources). */
/** Does a title share a real word with the part's topic? (pure) */
export function relevant(title: string, heading: string): boolean {
  const t = title.toLowerCase();
  const words = heading.replace(/^[^:]*:\s*/, "").toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4);
  return words.some((w) => t.includes(w.slice(0, Math.max(5, w.length - 2))));
}
/** Broader searches to try when the planned ones don't turn up enough: the topic itself, then the topic in a workplace. (pure) */
export function broaderSearches(heading: string): string[] {
  const topic = heading.replace(/^[^:]*:\s*/, "").replace(/[()&]/g, " ").replace(/\s+/g, " ").trim();
  return [...new Set([topic, `${topic} organizations`, `${topic} employees management`, `${topic} review`, `${topic} meta-analysis`])].filter((q) => q.length > 2);
}
const PICK_TOOL = {
  name: "rate_sources",
  description: "How well each candidate source fits this part of the assignment.",
  input_schema: {
    type: "object",
    properties: {
      ratings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "integer", description: "The candidate's number." },
            fit: { type: "integer", description: "5 = a core study or review on exactly this topic in this field; 4 = solid and on topic; 3 = related but off-angle; 2 = a different field or a narrow side case; 1 = unrelated or not a research article." },
          },
          required: ["n", "fit"],
        },
      },
    },
    required: ["ratings"],
  },
};
/** The best-fitting candidates: rated 4 or 5, best first, at most `need`. (pure) */
export function bestFit<T>(cands: T[], ratings: { n: number; fit: number }[], need: number, min = 4): T[] {
  const fit = new Map(ratings.map((r) => [r.n, r.fit]));
  return cands
    .map((c, i) => ({ c, f: fit.get(i + 1) ?? 0, i }))
    .filter((x) => x.f >= min)
    .sort((a, b) => b.f - a.f || a.i - b.i)
    .slice(0, need)
    .map((x) => x.c);
}
/** Ratings as the model sent them (sometimes a JSON string, numbers as strings) made usable. (pure) */
export function readRatings(raw: unknown): { n: number; fit: number }[] | null {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v)) return null;
  return v
    .map((x) => ({ n: Number((x as { n?: unknown })?.n), fit: Number((x as { fit?: unknown })?.fit) }))
    .filter((x) => Number.isInteger(x.n) && x.n > 0 && Number.isFinite(x.fit));
}
/** Rates candidate sources for one part, 15 at a time. null when no batch could be rated (callers fall back to title checks). */
export async function rateSources(p: Pick<Part, "heading" | "goal">, field: string, cands: Pick<Src, "title" | "container" | "year" | "notes">[]): Promise<{ n: number; fit: number }[] | null> {
  if (!cands.length) return [];
  const SIZE = 15;
  const batches = Array.from({ length: Math.ceil(cands.length / SIZE) }, (_, b) => cands.slice(b * SIZE, b * SIZE + SIZE));
  const rated = await Promise.all(
    batches.map(async (batch, b) => {
      const list = batch.map((c, i) => `[${i + 1}] ${c.title} (${c.container || "journal"}, ${c.year ?? "n.d."})\n    ${c.notes.slice(0, 450)}`).join("\n");
      for (const model of [models.fast(), models.smart()]) {
        const r = await callTool<{ ratings: unknown }>(
          {
            model,
            max_tokens: 1500,
            system: RATE_RULES,
            tools: [PICK_TOOL],
            tool_choice: { type: "auto" },
            messages: [{ role: "user", content: `Course and assignment: ${field.slice(0, 400)}\n\nThis part: ${p.heading}\nGoal: ${p.goal}\n\nCandidates (rate all ${batch.length}):\n${list}` }],
          },
          PICK_TOOL.name
        ).catch(() => null);
        const got = r?.ok ? readRatings(r.data.ratings) : null;
        if (got?.length) return got.filter((x) => x.n <= batch.length).map((x) => ({ n: x.n + b * SIZE, fit: x.fit }));
      }
      return null;
    })
  );
  if (rated.every((x) => x === null)) return null;
  return rated.flatMap((x) => x ?? []);
}
const RATE_RULES = `You pick research sources for one part of a college assignment, like a careful professor would. Rate every candidate, by its number.
High: a study or review squarely on this part's topic, as the course's field means it (e.g. "motivation" in organizational behavior = employee motivation at work), in a journal of that field or a close one.
A section name as the heading (Background, Options, Synthesis) means: judge fit to the assignment's topic and that section's goal.
Never a source about writing itself (APA style, citation accuracy, how to write a paper) unless the assignment is about that.
Low: the same word in another field (economics, medicine, engineering, education of children, etc.); a narrow side case (one small country's one industry, one unusual population) unless the part is about that; commentaries, editorials, book reviews, replies, conference abstracts; anything whose abstract doesn't support the part's point.`;
/** How long one part's research may take before writing starts anyway (Nov 29: a paper sat at 0 of 7 for 5 minutes). */
export const RESEARCH_BUDGET_MS = 40_000;
/** How long the self-check reviewer may take before it counts as "couldn't check". */
export const REVIEW_MS = 90_000;
/** A heading that names a section, not a topic ("Background", "Options", "Integrative synthesis"). (pure) */
export const genericHeading = (h: string) =>
  /^(executive summary|summary|abstract|introduction|background|context|options?|alternatives|recommendations?|conclusions?|discussion|analysis|methods?|methodology|literature review|results|findings|implications|limitations|reflection|integrative synthesis.*|synthesis.*|application plan|overview|next steps)$/i.test(h.replace(/^[^:]*:\s*/, "").replace(/\(.*?\)/g, "").trim());
type Search = typeof scholarly;
async function sourcesFor(p: Part, need: number, used: Set<string>, field: string, topic: string, until = Date.now() + RESEARCH_BUDGET_MS, search: Search = scholarly, ran: string[] = []): Promise<Src[]> {
  // a section heading says nothing about what to search for: use the assignment's topic for the wide searches
  const about = genericHeading(p.heading) ? topic : p.heading;
  const out: Src[] = [];
  const seen = new Set(used);
  const spare: Src[] = []; // related but off-angle (3 of 5): only used to reach the required count
  const rounds = [p.searches.filter((q) => !genericHeading(q)), broaderSearches(about)];
  for (let round = 0; round < rounds.length && out.length < need && Date.now() < until; round++) {
    // gather a pool, then keep only the ones that truly fit this part (Nov 28: an Indonesian multi-industry study,
    // an economics paper and a commentary got in because they came up first)
    const pool: Src[] = [];
    for (const q of rounds[round]) {
      if (pool.length >= 30 || Date.now() > until) break; // never stall a part on slow research
      const found = await search(q, 20).catch(() => []);
      if (found.length) ran.push(q);
      for (const f of found) {
        const key = (f.doi || f.url || f.title).toLowerCase();
        if (seen.has(key) || !f.notes || f.notes.length < 80 || !f.authors.length) continue;
        if (round && !relevant(f.title, about)) continue; // wide searches: only clearly on-topic titles
        seen.add(key);
        pool.push({ ...(f as Cite), notes: f.notes });
      }
    }
    const ratings = await rateSources(p, field, pool);
    const picked = ratings ? bestFit(pool, ratings, need - out.length) : pool.filter((f) => relevant(f.title, about)).slice(0, need - out.length);
    if (ratings) spare.push(...bestFit(pool, ratings.filter((r) => r.fit === 3), pool.length, 3));
    bb("assignment", "source_fit", { heading: p.heading.slice(0, 40), round, pool: pool.length, kept: picked.length, rated: ratings ? ratings.length : false, fits: ratings ? [5, 4, 3, 2, 1].map((f) => ratings.filter((r) => r.fit === f).length).join("/") : "" });
    for (const f of picked) {
      used.add((f.doi || f.url || f.title).toLowerCase());
      out.push(f);
    }
  }
  // still short of what the assignment requires: the closest of the rest, never anything rated 2 or below
  for (const f of spare) {
    if (out.length >= need) break;
    used.add((f.doi || f.url || f.title).toLowerCase());
    out.push(f);
  }
  return out;
}

/** One part, at its full length. The model can spend its budget thinking and stop early (Nov 28: parts came back
 *  with 0-133 of 825 words), so: lots of room, and if it comes back short, continue from exactly where it stopped. */
const REVIEW_TOOL = {
  name: "review_parts",
  description: "Whether each part meets the assignment's requirements.",
  input_schema: {
    type: "object",
    properties: {
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "integer", description: "The part's number." },
            ok: { type: "boolean" },
            problems: { type: "array", items: { type: "string" }, description: "Specific, fixable problems a professor would mark down. Empty when ok." },
          },
          required: ["n", "ok", "problems"],
        },
      },
    },
    required: ["parts"],
  },
};
/** The reviewer's answer made usable (lists sometimes arrive as JSON text). (pure) */
export function readReview(raw: unknown, count: number): { n: number; ok: boolean; problems: string[] }[] | null {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v)) return null;
  return v
    .map((x) => {
      const o = (x ?? {}) as { n?: unknown; ok?: unknown; problems?: unknown };
      let probs = o.problems;
      if (typeof probs === "string") {
        try {
          probs = JSON.parse(probs);
        } catch {
          probs = [probs];
        }
      }
      const problems = (Array.isArray(probs) ? probs : []).map((q) => String(q).trim()).filter(Boolean).slice(0, 5);
      return { n: Number(o.n), ok: o.ok === true || o.ok === "true" || !problems.length, problems };
    })
    .filter((x) => Number.isInteger(x.n) && x.n >= 1 && x.n <= count);
}
/** Reviews some of the parts (`which`, 0-based) in one call. Throws when it can't answer, so the caller can tell an
 *  error (try once more) from a timeout (never call again: it may still be running). */
async function reviewParts(brief: string, spec: Spec, plan: { parts: Part[] }, texts: string[], which: number[], exps: string[], fulls: boolean[]) {
  const parts = which.map((i) => { const p = plan.parts[i]; return `### Part ${i + 1}: ${p.heading}\nGoal: ${p.goal}\nRequired structure: ${p.components.join(" | ") || "(as the goal says)"}\n${exps[i] ? `What the student gave for this part (so it is NOT invented):\n${exps[i]}\n` : ""}${p.experience ? (exps[i] && fulls[i] ? "The student already answered this part (their answer is shown above), so a problem about something they didn't say must be fixed by cutting it, never by asking for a placeholder.\n" : "Needs the student's own experience (a [YOUR EXAMPLE: ...] placeholder is the correct way to leave it for them).\n") : ""}Text:\n${(texts[i] || "(not written)").slice(0, 6000)}`; }).join("\n\n");
  const others = plan.parts.map((p, i) => (which.includes(i) ? "" : `${i + 1}. ${p.heading}`)).filter(Boolean).join("; ");
  const r = await callTool<{ parts: unknown }>(
    {
      model: models.smart(),
      max_tokens: 3000,
      system: `You check a college student's draft against the assignment's requirements, like a strict teaching assistant, before the student sees it. For each part decide ok or not.
Flag only real problems a professor would mark down: a required component missing or out of order; not doing what the part's goal asks; off topic; text that talks to the student or about the AI instead of being the assignment; a personal story, the student's own research process, or a real-sounding company presented as fact when the student never gave it (bracketed placeholders are fine); invented statistics or quotes.
Don't flag length, citation formatting or style preferences. Problems must be short and specific enough to fix.`,
      tools: [REVIEW_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `The assignment's requirements:\n${brief.slice(0, 6000)}\n\n${others ? `Other parts of this assignment (checked separately; don't judge them): ${others}\n\n` : ""}The draft, part by part (check each of these):\n\n${parts}` }],
    },
    REVIEW_TOOL.name
  );
  if (!r.ok) throw new Error(r.text);
  const got = readReview(r.data.parts, plan.parts.length);
  if (!got) throw new Error("unreadable review");
  return got.filter((x) => which.includes(x.n - 1));
}
/** Parts per reviewer call. One call for a whole 8-part journal took longer than REVIEW_MS (Dec 3), so the review
 *  runs in small batches side by side: each finishes well inside the limit. */
export const REVIEW_BATCH = 3;
/** The whole self-check: every written part, in batches. A batch that errors is asked once more; one that times out
 *  is not (it may still be running). Returns what was reviewed and the parts no batch answered for. */
async function selfReview(brief: string, spec: Spec, plan: { parts: Part[] }, texts: string[], exps: string[], fulls: boolean[], aborted?: () => boolean) {
  const written = plan.parts.map((_, i) => i).filter((i) => texts[i]);
  const batches = Array.from({ length: Math.ceil(written.length / REVIEW_BATCH) }, (_, b) => written.slice(b * REVIEW_BATCH, b * REVIEW_BATCH + REVIEW_BATCH));
  const how = { ok: 0, errors: 0, timeouts: 0 };
  const done = await Promise.all(
    batches.map(async (which) => {
      let r = await settle(reviewParts(brief, spec, plan, texts, which, exps, fulls), REVIEW_MS);
      if (r.status === "error" && !aborted?.()) {
        how.errors++;
        r = await settle(reviewParts(brief, spec, plan, texts, which, exps, fulls), REVIEW_MS);
      }
      if (r.status === "ok") how.ok++;
      else if (r.status === "timeout") how.timeouts++;
      else how.errors++;
      return r.status === "ok" ? r.value : null;
    })
  );
  const review = done.flatMap((x) => x ?? []);
  return { review: done.some((x) => x) ? review : null, missing: written.filter((i) => !review.some((x) => x.n === i + 1)), how };
}

const SUPPORT_TOOL = {
  name: "cite_support",
  description: "Which listed source, if any, supports each sentence.",
  input_schema: {
    type: "object",
    properties: {
      picks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            n: { type: "integer", description: "The sentence's number." },
            source: { type: "integer", description: "The number of the listed source whose abstract directly supports this sentence's claim. 0 if none clearly does." },
          },
          required: ["n", "source"],
        },
      },
    },
    required: ["picks"],
  },
};
/** The checker's picks, one per sentence (0 = none supports it). A sentence it skipped counts as 0 (highlighted,
 *  never guessed); an unreadable answer is null (nothing repaired). (pure) */
export function readPicks(raw: unknown, count: number): number[] | null {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(v)) return null;
  const out = Array.from({ length: count }, () => 0);
  for (const x of v) {
    const n = Number((x as { n?: unknown })?.n);
    const src = Number((x as { source?: unknown })?.source);
    if (Number.isInteger(n) && n >= 1 && n <= count && Number.isInteger(src) && src >= 0) out[n - 1] = src;
  }
  return out;
}
/** Reads each ghost citation's sentence against the listed abstracts: which real source (if any) supports it. */
export const supportChecker: Checker = async (asks, cands) => {
  const list = cands.map((c, i) => `[${i + 1}] ${whoOf(c, "APA")} (${c.year ?? "n.d."}): ${c.title ?? ""}\n    abstract: ${(c.notes ?? "").slice(0, 450)}`).join("\n");
  const sents = asks.map((a, i) => `${i + 1}. ${a.sentence}\n   (it cites ${a.cite}, which is NOT in the reference list)`).join("\n");
  const r = await within(
    callTool<{ picks: unknown }>(
      {
        model: models.fast(),
        max_tokens: 800,
        system: "You check citations in a college paper. Each numbered sentence cites a work that isn't in the paper's reference list. For each, name the listed source whose abstract directly supports the sentence's claim, or 0 if none clearly does. Never pick a source just because it is on the same topic. When unsure, 0.",
        tools: [SUPPORT_TOOL],
        tool_choice: { type: "auto" },
        messages: [{ role: "user", content: `Listed sources:\n${list}\n\nSentences:\n${sents}` }],
      },
      SUPPORT_TOOL.name
    ),
    CHECK_MS,
    null
  );
  return r?.ok ? readPicks(r.data.picks, asks.length) : null;
};

/** Not assignment text: the model talking to the student instead (declining, offering options, asking what
 *  they want). That must never land in their paper. (pure) */
export function notAssignmentText(t: string): boolean {
  return (
    /\bI (won't|will not|can't|cannot|am not able to|'m not able to) (write|continue|draft|do|finish|complete|produce)\b/i.test(t) ||
    /\bhere'?s what I can (do|help with)\b/i.test(t) ||
    /\b(which (one )?would (help|you like)|want me to|would you like me to|let me know if)\b[^.]*\?/i.test(t) ||
    /\bI'?m treating (it|this|the course) as\b/i.test(t) ||
    /^\s*[-*]\s+\*\*/m.test(t)
  );
}
export { asStatedFact, leaveProcessForStudent, madeUpProcess, PROCESS_CHECKED, processChecks, unhighlightProcess } from "./researchProcess";
/** Markdown that slips in (bold, bullets, headings) as plain paper text. (pure) */
export const plainText = (t: string) =>
  t
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .trim();
export async function writePartFull(brief: string, spec: Spec, p: Part, i: number, srcs: Src[], experience: string, soFar: string, fix = "", answered = false): Promise<string> {
  let text = "";
  for (let round = 0; round < 4 && countWords(text) < p.words * 0.9; round++) {
    const left = Math.max(120, p.words - countWords(text));
    const more = await writePart(brief, spec, p, i, srcs, experience, soFar, text, round === 0 ? Math.max(12000, p.words * 6 + 6000) : 20000, left, fix, answered).catch((e) => {
      bb("assignment", "part_error", { n: i + 1, round, error: (e as Error).message.slice(0, 100) });
      return "";
    });
    if (!more.trim()) continue;
    if (notAssignmentText(more)) {
      bb("assignment", "part_declined", { n: i + 1, round, said: more.slice(0, 160) });
      return round ? text : ""; // never keep the model's message to the student as paper text
    }
    // a cut-off sentence continues on the same line; a finished paragraph starts a new one
    text = !text ? more.trim() : /[.!?"”)\]]\s*$/.test(text) ? `${text}\n\n${more.trim()}` : `${text} ${more.trim()}`;
    if (round) bb("assignment", "part_continued", { n: i + 1, round, words: countWords(text), target: p.words });
  }
  return text;
}
async function writePart(brief: string, spec: Spec, p: Part, i: number, srcs: Src[], experience: string, soFar: string, sofarPart = "", room = 12000, left = p.words, fix = "", answered = false): Promise<string> {
  const style = spec.style === "MLA" ? "MLA" : "APA";
  const list = srcs.map((s, n) => `[${n + 1}] cite as ${citeAs(s, style)}: ${s.title} (${s.container || "journal"}, ${s.year ?? ""})\n    abstract: ${s.notes}`).join("\n");
  const books = (spec.textbooks ?? []).map((b) => `- cite as ${citeAs({ authors: b.names, year: b.year }, style)}: ${b.reference}`).join("\n");
  const needsMe = p.experience;
  const r = await callClaude({
    model: models.smart(),
    max_tokens: room,
    system: `${persona()}\nYou write ONE part of a college student's assignment as a draft they asked for, exactly to its instructions. The student was shown their course's AI policy and decides how to use this draft, so never comment on the policy, never address the student, never offer options or ask questions: output only the assignment text itself. Write it at a strong undergraduate level, ${spec.voice || "clear and specific"}. No headings, no bullet points, no filler or clichés. Paragraphs separated by blank lines. ${sofarPart ? `Length of what you add now: about ${left} words (the whole part must reach ${p.words}).` : `Length: ${Math.round(p.words * 0.95)} to ${Math.round(p.words * 1.08)} words. Write the whole part now, at full length.`}
Required structure for this part (follow it, in this order, with these proportions):
${p.components.map((c) => `- ${c}`).join("\n") || "- (as the goal says)"}
Sources: cite ONLY the sources listed, in ${style} in-text style exactly as shown ("cite as"), only for what their abstracts support. ${srcs.length >= 2 ? "Put them in conversation: compare findings, methods, limits; never one paragraph per article." : ""} Never invent sources, quotes, statistics or page numbers. Every in-text citation must be one of the "cite as" forms above (or a textbook below): never cite a work from memory, and never cite a study that an abstract only mentions. Name a theory or classic idea without citing its originator unless that work is in your list.${books ? ` The course textbooks below may also be cited, exactly as shown, for what they cover:\n${books}` : ""}
Never state as fact anything about how the student worked (their research steps, drafts, tools, AI use, what they checked). Only if THIS part's own goal or structure asks for that, write a "[YOUR EXAMPLE: ...]" placeholder telling them what to describe; otherwise leave it out entirely.
A made-up organization or scenario must be plainly framed as hypothetical ("Consider a hypothetical..."); never present an invented company, person or event as real or as the student's own.
${needsMe ? (experience ? `The student's own real experience for this part is below: use it, in first person, faithfully. Don't add events, people, feelings, reactions, habits or details they didn't give.` : `This part needs the student's own real experience and they haven't given it. NEVER invent one. Where it goes, write a bracketed placeholder paragraph that tells them exactly what to add, starting with "[YOUR EXAMPLE:" and ending with "]", and write everything else around it.`) : "Don't invent personal experiences."}`,
    messages: [
      {
        role: "user",
        content: `The assignment's requirements:\n${brief.slice(0, 6000)}\n\nThis part (${i + 1} of ${spec.parts.length}): ${p.heading}\nGoal: ${p.goal}\n\nSources:\n${list || "(none found: write from the course material and don't cite)"}\n\n${experience ? `The student's experience:\n${experience}\n\n` : ""}${soFar.slice(0, 3000)}\n\n${sofarPart ? `What's written of THIS part so far:\n${sofarPart}\n\nContinue it from exactly where it stops (finish a cut-off sentence first), covering the rest of the required structure. Don't repeat anything already written.` : `Write this part now.${fix ? `\n\nA reviewer checked an earlier draft of this part against the requirements and found these problems. Write it fresh and make sure none of them happen again:\n${fix}${experience && answered ? `\nThe student already gave their experience for this part (above). Do not write any [YOUR EXAMPLE: ...] placeholder for anything they already told you: cut any detail they didn't give and keep to what they said; you may still reflect on it in general terms. A placeholder is only for something the instructions require that they did not give, such as how they did their research.` : ""}` : ""}`}`,
      },
    ],
  });
  if (!r.ok) throw new Error(r.text);
  return r.data.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
}

export type PartStatus = { heading: string; target: number; words: number; status: "waiting" | "sources" | "writing" | "done" | "short" | "failed" };
export type SpecProgress = { stage: "plan" | "writing" | "doc" | "done" | "error"; text: string; parts: PartStatus[]; url?: string; live?: string; say?: string };
type DocMaker = (title: string, paras: Para[], style: Spec["style"]) => Promise<{ url: string }>;

/** The finished work as one Google Doc, made in one go once every part is written (no half-written doc). */
const googleDoc: DocMaker = async (title, paras, style) => {
  const doc = await docsNew(title);
  let at = 1;
  for (let i = 0; i < paras.length; i += 40) {
    const { requests, next } = docRequests(paras.slice(i, i + 40), at, style);
    await docsBatch(doc.id, requests);
    at = next;
  }
  return { url: doc.url };
};

/** A heading short enough to say: "Introduction", not "Part 1: Introduction and Background (300 words)". (pure) */
export function shortHeading(h: string): string {
  const t = h.replace(/^(part|section|topic)\s*\d+\s*[:.\-]\s*/i, "").replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  const w = t.split(" ");
  return w.length > 5 ? w.slice(0, 5).join(" ") : t || "The first part";
}

/** Run at most n jobs at once, in the order they're added. */
function limiter(n: number) {
  let running = 0;
  const queue: (() => void)[] = [];
  return <T>(job: () => Promise<T>): Promise<T> =>
    new Promise<T>((done, fail) => {
      const go = () => {
        running++;
        job().then(done, fail).finally(() => {
          running--;
          queue.shift()?.();
        });
      };
      if (running < n) go();
      else queue.push(go);
    });
}

/** Where a paper got to: saved after every step so a stop, a quit, a crash or Google signing out never loses work. */
export type WriteState = { plan: { title: string; parts: Part[] }; srcs: Src[][]; researched: boolean[]; texts: string[]; searched?: string[] };
/** Parts that still need writing: anything under 85% of its length. (pure) */
export const partsLeft = (st: Pick<WriteState, "plan" | "texts">) => st.plan.parts.map((p, i) => i).filter((i) => countWords(unhighlightProcess(withoutNoteSpot(st.texts[i] ?? ""))) < st.plan.parts[i].words * 0.85);
export class Stopped extends Error {
  constructor() {
    super("Stopped");
  }
}

export async function writeToSpec(brief: string, spec: Spec, answers: Answers, opts: { course?: string; name?: string; onProgress: (p: SpecProgress) => void; aborted?: () => boolean; makeDoc?: DocMaker; parallel?: number; resume?: WriteState | null; save?: (st: WriteState) => void; search?: Search; researchMs?: number; selfCheck?: boolean; live?: LiveDoc; citeChecker?: Checker | null }) {
  const t0 = Date.now();
  const status: PartStatus[] = spec.parts.map((p) => ({ heading: p.heading, target: p.words, words: 0, status: "waiting" }));
  const tell = (stage: SpecProgress["stage"], text: string, url?: string, more: { live?: string; say?: string } = {}) => opts.onProgress({ stage, text, parts: status.map((x) => ({ ...x })), url, ...more });
  const back = opts.resume && opts.resume.plan.parts.length === spec.parts.length ? opts.resume : null;
  if (!back) tell("plan", "Laying out every part…");
  const plan = back?.plan ?? (await finalParts(brief, spec, answers));
  plan.parts.forEach((p, i) => (status[i].heading = p.heading));
  const outline = `The whole assignment (other parts are written separately; don't repeat them):\n${plan.parts.map((p, n) => `${n + 1}. ${p.heading}: ${p.goal}`).join("\n")}`;
  // a part about how the student worked, and they didn't say: never written, only a spot for them (below)
  const yours = spec.parts.map((p, i) => asksOwnProcess(p) && !experienceFor(spec, answers, p.heading, i));
  // a part with other content too: Milo writes the rest, and the note alone is theirs unless they told him
  const folded = plan.parts.map((p, i) => foldedPart(spec, answers, p, i));
  const asWritten = plan.parts.map((p, i) => folded[i]?.part ?? p);
  const expOf = (i: number) => (folded[i] && !folded[i]!.how ? folded[i]!.said : experienceFor(spec, answers, plan.parts[i].heading, i));
  const fullOf = (i: number) => (folded[i] && !folded[i]!.how ? folded[i]!.full : fullyAnswered(spec, answers, plan.parts[i].heading, i));
  const texts: string[] = plan.parts.map((_, i) => {
    const t = back?.texts[i] ?? "";
    // (they answered the note since: the part is written again with it)
    if (yours[i] || (folded[i]?.how && withoutNoteSpot(t) !== t)) return "";
    return withoutNoteSpot(t);
  });
  const searched: string[] = [...(back?.searched ?? [])];
  const srcs: Src[][] = plan.parts.map((_, i) => back?.srcs[i] ?? []);
  const researched: boolean[] = plan.parts.map((_, i) => !!back?.researched[i]);
  const used = new Set<string>(srcs.flat().map((f) => (f.doi || f.url || f.title).toLowerCase()));
  const save = () => {
    try {
      opts.save?.({ plan, srcs, researched, texts, searched });
    } catch {
      /* saving progress must never stop the writing */
    }
  };
  save();
  plan.parts.forEach((p, i) => {
    if (!partsLeft({ plan, texts }).includes(i)) Object.assign(status[i], { words: countWords(unhighlightProcess(texts[i])), status: "done" });
  });
  // watch it write: the doc opens now with every heading, and each part appears in it as soon as it's written
  const me = spec.style === "MLA" ? getProfile() : null;
  const header: Para[] = spec.style === "MLA" ? [me?.name || opts.name, opts.course, mlaDate()].filter(Boolean).map((text) => ({ text: String(text), role: "header" as const })) : [];
  const live = opts.live && !opts.aborted?.() ? await opts.live.start(plan.title, skeletonOf(header, plan.title, plan.parts.map((p) => p.heading)), spec.style === "MLA" ? "MLA" : "APA").catch((e) => (bb("assignment", "live_start_failed", { error: (e as Error).message.slice(0, 100) }), null)) : null;
  const liveOn = !!(live && opts.live);
  if (live) {
    tell("writing", "Your doc is open. Watch it come together.", undefined, { live: live.url, say: "Your doc is open. Watch it come together." });
    plan.parts.forEach((_, i) => status[i].status === "done" && texts[i] && opts.live!.show(i, plan.parts.length, texts[i]));
  }
  let saidSources = false;
  let saidFirst = false;
  tell("writing", back ? "Picking up where I left off…" : "Finding research and writing each part…");
  const writeOne = async (p: Part, i: number) => {
    if (opts.aborted?.() || status[i].status === "done") return;
    status[i].status = "writing";
    tell("writing", `Writing ${p.heading}…`);
    for (let attempt = 0; attempt < 2 && countWords(texts[i]) < p.words * 0.85; attempt++) {
      if (opts.aborted?.()) return;
      // a second attempt starts fresh (a broken first try isn't patched)
      const t = await writePartFull(brief, spec, asWritten[i], i, srcs[i], expOf(i), outline, "", fullOf(i)).catch((e) => {
        bb("assignment", "part_error", { n: i + 1, attempt, error: (e as Error).message.slice(0, 100) });
        return "";
      });
      if (countWords(t) > countWords(texts[i])) texts[i] = t;
    }
    texts[i] = plainText(texts[i]);
    save();
    status[i].words = countWords(unhighlightProcess(texts[i]));
    status[i].status = !texts[i] ? "failed" : status[i].words < p.words * 0.85 ? "short" : "done";
    bb("assignment", "part", { n: i + 1, words: status[i].words, target: p.words, sources: srcs[i].length, status: status[i].status });
    if (liveOn && texts[i]) opts.live!.show(i, plan.parts.length, texts[i]);
    const doneN = status.filter((x) => x.status === "done" || x.status === "short").length;
    const line = liveOn && texts[i] && !saidFirst ? ((saidFirst = true), `${shortHeading(p.heading)} is in. ${doneN === status.length ? "That's every part." : "More coming."}`) : undefined;
    tell("writing", `${doneN} of ${status.length} parts written`, undefined, { say: line });
  };
  // each part starts writing the moment its research is in (up to 3 at once), while the next part's research
  // runs: words show up within a minute instead of after all the research
  const slot = limiter(opts.parallel ?? 3);
  const writing: Promise<void>[] = [];
  for (let i = 0; i < plan.parts.length; i++) {
    if (opts.aborted?.()) break;
    const p = plan.parts[i];
    if (status[i].status === "done" || yours[i]) continue;
    const need = needsSources(spec.parts[i], spec.sourceRule.perPart);
    if (need && !researched[i]) {
      status[i].status = "sources";
      tell("writing", `Finding research for ${p.heading}…`);
      srcs[i] = await sourcesFor(p, need, used, `${plan.title}. ${brief.slice(0, 300)}`, plan.title.replace(/^(policy brief|research paper|essay|report|assignment)\s*[:\-]\s*/i, ""), Date.now() + (opts.researchMs ?? RESEARCH_BUDGET_MS), opts.search, searched).catch(() => []);
      status[i].status = "waiting";
      researched[i] = true;
      save();
      bb("assignment", "sources", { n: i + 1, found: srcs[i].length, need });
      if (liveOn && !saidSources && srcs[i].length) {
        saidSources = true;
        tell("writing", `Found ${srcs[i].length} sources for ${p.heading}`, undefined, { say: `Found ${srcs[i].length === 1 ? "a source" : `${srcs[i].length} sources`} for ${shortHeading(p.heading)}.` });
      }
    }
    writing.push(slot(() => writeOne(p, i)));
  }
  await Promise.all(writing);
  if (opts.aborted?.()) throw new Stopped(); // everything written so far is saved: a resume writes only what's left
  yours.forEach((mine, i) => mine && Object.assign(status[i], { words: 0, target: 0, status: "done" }));
  // never what the student did stated as fact unless they said it (Dec 1 nightly: the journal's "Research Process Note").
  // Nothing is ever deleted: each such sentence stays word for word inside a yellow [CHECK: ...] highlight (below).
  // If the reviewer flags the part anyway, its one self-check rewrite is also told about them; no extra AI call.
  const exps = plan.parts.map((_, i) => expOf(i));
  const fulls = plan.parts.map((_, i) => fullOf(i));
  // what stands behind a sentence: their answers for the part's content (a note about sources is no story), and
  // whether the part is about work they did themselves, where a passive hides an "I"
  const said = plan.parts.map((_, i) => folded[i]?.said ?? exps[i]);
  const lab = spec.parts.map(ownWork);
  const everything = spec.questions.map((q) => answerText(answers[q.id])).filter(Boolean).join("\n\n");
  const madeUp = plan.parts.map((_, i) => (texts[i] ? madeUpOwn(texts[i], said[i], everything, lab[i]) : []));
  madeUp.forEach((bad, i) => bad.length && bb("assignment", "made_up_process", { n: i + 1, sentences: bad.length, first: bad[0].slice(0, 120) }));
  const processFix = (bad: string[]) => `- It states as fact how the student did their research, or something else they did or felt, which they never told you: "${bad.slice(0, 3).join('" "')}". Don't describe their searches, databases, checks, drafts, tools or experiences; where the instructions ask for that, write one "[YOUR EXAMPLE: ...]" placeholder telling them what to describe.`;
  // Milo checks his own work before the student sees it: a reviewer reads every part against the instructions,
  // and any part with a real problem is rewritten once with the problems spelled out (Nov 29: the reel lesson,
  // and the made-up research process and invented company Jake found by hand)
  const leftover: string[] = [];
  const unchecked: string[] = [];
  if (opts.selfCheck !== false && !yours.every(Boolean)) {
    tell("writing", "Checking it against the instructions…", undefined, { say: liveOn ? "Every part's written. Now I'm checking it against the instructions." : undefined });
    // the check itself can fail (an error, a timeout, an answer that can't be read): one more try, then the
    // student is told plainly which parts weren't checked. Never a silent pass (RC4).
    // in small batches side by side; a batch that errored is tried once more, one that timed out may still be
    // running (and billing), so never twice. Parts no batch answered for are named, never passed.
    const { review, missing, how } = await selfReview(brief, spec, { parts: asWritten }, texts, exps, fulls, opts.aborted);
    const flagged = (review ?? []).filter((x) => !x.ok && x.problems.length && texts[x.n - 1]);
    const notReviewed = review ? missing.map((i) => plan.parts[i].heading) : [];
    if (!review) unchecked.push(COULDNT.selfCheck);
    else if (notReviewed.length) unchecked.push(COULDNT.selfCheckParts(notReviewed));
    bb("assignment", "self_check", { reviewed: !!review, flagged: flagged.map((x) => x.n), notReviewed: notReviewed.length, ...how });
    const fixes = new Map<number, string[]>(flagged.map((x) => [x.n - 1, x.problems.map((q) => `- ${q}`)]));
    madeUp.forEach((bad, i) => bad.length && fixes.has(i) && fixes.set(i, [...(fixes.get(i) ?? []), processFix(bad)]));
    await Promise.all(
      [...fixes].map(([i, problems]) =>
        slot(async () => {
          const p = plan.parts[i];
          const reviewer = flagged.find((x) => x.n === i + 1);
          tell("writing", `Fixing ${p.heading}…`);
          const t = opts.aborted?.() ? "" : plainText(await writePartFull(brief, spec, asWritten[i], i, srcs[i], exps[i], outline, problems.join("\n"), fulls[i]).catch(() => ""));
          // (shorter by no more than the made-up sentences it dropped is a good rewrite, not a cut-off one)
          if (t && countWords(t) + countWords(madeUp[i].join(" ")) >= p.words * 0.85 && !notAssignmentText(t)) {
            texts[i] = t;
            status[i].words = countWords(t);
            save();
            bb("assignment", "self_fixed", { n: i + 1, process: !!madeUp[i].length });
          } else if (reviewer) leftover.push(`${p.heading}: ${reviewer.problems[0]}`);
        })
      )
    );
  }
  // whatever still states something the student did that Milo can't know (or came back in a rewrite) is highlighted for the student,
  // word for word: no citation, claim or word is lost. Then the part's length and status are counted again.
  plan.parts.forEach((p, i) => {
    if (!texts[i]) return;
    const t = leaveOwnForStudent(texts[i], said[i], everything, lab[i]);
    if (t === texts[i]) return;
    texts[i] = t;
    status[i].words = countWords(unhighlightProcess(t)); // the notes aren't the paper's words
    status[i].status = status[i].words < p.words * 0.85 ? "short" : "done";
    bb("assignment", "process_highlighted", { n: i + 1, sentences: processChecks(t), words: status[i].words, target: p.words });
    save();
  });
  // the reference list, then the whole doc in one go
  const style = spec.style === "MLA" ? "MLA" : "APA";
  // in-text citations and the reference list must match (JAK-11): a citation to nothing is matched to a real
  // reference, or re-pointed at a listed source that supports the sentence, or highlighted for the student; never a
  // ghost. Uncited sources are dropped from the list.
  const books = spec.textbooks ?? [];
  const bookSrcs = books.map((b) => ({ authors: b.names, year: b.year }));
  const rep = await repairCitations(texts, srcs, bookSrcs, style, opts.citeChecker === undefined ? supportChecker : opts.citeChecker);
  rep.texts.forEach((t, i) => (texts[i] = t));
  if (rep.fixes.length) {
    bb("assignment", "citations_repaired", { fixes: rep.fixes.slice(0, 8).map((f) => `${f.how}: ${f.was} -> ${f.now}`.slice(0, 120)), checked: rep.checked });
    save();
  }
  const swapped = rep.fixes.filter((f) => f.how === "supported").length;
  if (swapped) unchecked.push(`Re-pointed ${swapped} citation${swapped > 1 ? "s to sources" : " to a source"} in your list: check the highlighted spot${swapped > 1 ? "s" : ""}`);
  if (!rep.checked && rep.unknown.length) unchecked.push(`Couldn't check ${rep.unknown.length === 1 ? "a citation" : "some citations"} against your sources (highlighted)`);
  const cc = checkCitations(texts, [...srcs.flat(), ...bookSrcs], style);
  const bookCited = cc.cited.slice(srcs.flat().length);
  let k = 0;
  const kept = srcs.map((list) => list.filter(() => cc.cited[k++]));
  const all = kept.flat();
  if (cc.unknown.length || all.length < srcs.flat().length) bb("assignment", "citations", { unknown: cc.unknown.map((u) => u.raw).slice(0, 8), uncited: srcs.flat().length - all.length });
  // the student's own spots go in last: what the assignment asks for isn't a citation of the paper
  yours.forEach((mine, i) => {
    if (!mine) return;
    texts[i] = processSpot(plan.parts[i], { searches: searched, kept: srcs.flat().length });
    if (liveOn) opts.live!.show(i, plan.parts.length, texts[i]);
    save();
  });
  folded.forEach((f, i) => {
    if (!f || f.how || !texts[i]) return;
    texts[i] = `${texts[i]}\n\n${noteSpot(f.note, { searches: searched, kept: srcs.flat().length })}`;
    if (liveOn) opts.live!.show(i, plan.parts.length, texts[i]);
    save();
  });
  const paras: Para[] = [
    ...header,
    { text: plan.title, role: "title" },
    ...plan.parts.flatMap((p, i) => [
      { text: p.heading, role: "heading" as const },
      ...(texts[i]
        ? texts[i].split(/\n\s*\n/).map((x) => ({ text: x.trim(), role: "body" as const }))
        : [{ text: `[MILO DIDN'T WRITE THIS PART: ${p.goal} Your sources for it are in the reference list.]`, role: "body" as const }]),
      // research couldn't be reached for a part that needs it: say so right there, not just in a list
      ...(texts[i] && needsSources(spec.parts[i], spec.sourceRule.perPart) > 0 && !kept[i].length ? [{ text: "[ADD: this part needs a source or two. I couldn't reach the research databases for it.]", role: "body" as const }] : []),
    ]),
    ...(all.length || bookCited.some(Boolean) ? [{ text: style === "APA" ? "References" : "Works Cited", role: "cited_title" as const }, ...[...all.map((x) => citeLine(x, style)), ...books.filter((_, j) => bookCited[j]).map((b) => b.reference)].sort((a, b) => a.localeCompare(b)).map((text) => ({ text, role: "cited" as const }))] : []),
  ];
  tell("doc", liveOn ? "Formatting it and adding your references…" : "Putting it in your Google Doc…", undefined, { say: liveOn ? "Formatting it and adding your references." : undefined });
  // the live doc gets the finished paper; if that fails for any reason, a fresh doc made in one go
  const doc = (liveOn ? await opts.live!.finish(paras, spec.style === "MLA" ? "MLA" : "APA").catch((e) => (bb("assignment", "live_finish_failed", { error: (e as Error).message.slice(0, 100) }), null)) : null) ?? (await (opts.makeDoc ?? googleDoc)(plan.title, paras, spec.style));
  const done: Written[] = plan.parts.map((p, i) => ({ heading: p.heading, words: status[i].words, sources: kept[i].length, placeholders: (texts[i].match(/\[YOUR EXAMPLE:/g) ?? []).length, steps: processChecks(texts[i]), yours: yours[i] }));
  const notWritten = plan.parts.filter((_, i) => !texts[i]).map((p) => p.heading);
  const checks = complianceOf(spec, done, all.length);
  const words = done.reduce((n, d) => n + d.words, 0);
  const target = wordsToWrite(spec, done); // a part left whole for the student isn't Milo's to reach
  bb("assignment", "written", { parts: done.length, words, target, sources: all.length, seconds: Math.round((Date.now() - t0) / 1000), met: checks.filter((c) => c.ok).length, of: checks.length });
  tell("done", "Done", doc.url);
  if (leftover.length) checks.push({ ok: false, label: `Check these: ${leftover.join("; ")}` });
  for (const u of unchecked) checks.push({ ok: false, label: u });
  if (cc.unknown.length) checks.push({ ok: false, label: `${cc.unknown.length} citation${cc.unknown.length > 1 ? "s" : ""} not in the reference list (highlighted to check)` });
  if (notWritten.length) checks.unshift({ ok: false, label: `Not written: ${notWritten.join(", ")} (highlighted in the doc)` });
  const spots = plan.parts.filter((_, i) => /\[YOUR EXAMPLE:/.test(texts[i])).map((p) => p.heading.replace(/^Topic \d+ \((OB|Strategy)\):\s*/, ""));
  return { url: doc.url, title: plan.title, words, target, sources: all.length, checks, placeholders: done.reduce((n, d) => n + d.placeholders, 0), spots, steps: done.reduce((n, d) => n + (d.steps ?? 0), 0), notWritten, unknownCites: cc.unknown.length, citeIssues: cc.unknown.map((u) => u.raw), texts, paras };
}
