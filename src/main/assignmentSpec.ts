// Turn an assignment's instructions (D2L + attached prompt + syllabus) into an exact spec Milo writes to:
// every required part, its length and structure, the source rules, the voice and format, what the student must
// choose (topics), and what only the student knows (their own experiences), asked in a short form first.
// Nothing personal is ever made up. Normalizing and the compliance check are pure (tested).

import { callTool, persona } from "./brain";
import { log as bb } from "./blackbox";
import { models } from "./gateway";

export type SpecPart = { heading: string; goal: string; words: number; components: string[]; sources: number; experience: boolean };
export type Spec = {
  title: string;
  style: "APA" | "MLA" | "Chicago";
  voice: string;
  totalWords: number;
  parts: SpecPart[];
  sourceRule: { minTotal: number; perPart: number; scholarly: boolean; notCounted: string };
  choices: { id: string; question: string; options: string[]; pick: number }[];
  questions: { id: string; question: string; hint: string; part: string }[];
  checks: string[];
  aiPolicy: string;
  /** The course's own textbooks/readings the student may cite (not counted toward a source minimum). */
  textbooks: { reference: string; names: string[]; year?: number }[];
};
export type Answers = Record<string, string | string[]>;

const SPEC_TOOL = {
  name: "assignment_spec",
  description: "Exactly what this assignment requires.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "A specific working title." },
      style: { type: "string", enum: ["APA", "MLA", "Chicago", "unspecified"] },
      voice: { type: "string", description: "e.g. 'first person, reflective, professional'." },
      total_words: { type: "number", description: "Total target words (pages x 275 for double-spaced pages)." },
      part_headings: { type: "array", items: { type: "string" }, description: "EVERY required part in order, matching the instructions exactly (e.g. six topic entries + a synthesis). If parts depend on topics the student chooses, name them generically ('Topic entry 1 (OB)')." },
      source_rule: {
        type: "object",
        properties: {
          min_total: { type: "number" },
          per_part: { type: "number" },
          scholarly: { type: "boolean", description: "Peer-reviewed / scholarly sources required?" },
          not_counted: { type: "string", description: "What doesn't count toward the minimum (e.g. 'the assigned textbooks')." },
        },
        required: ["min_total", "per_part", "scholarly", "not_counted"],
      },
      choices: {
        type: "array",
        description: "ONLY when the instructions explicitly tell the student to choose something (e.g. 'select 3 OB topics from the assigned reading'), with the real options listed in the material. Empty otherwise: a topic Milo can decide, or one already given, is not a choice.",
        items: { type: "object", properties: { id: { type: "string" }, question: { type: "string" }, options: { type: "array", items: { type: "string" } }, pick: { type: "number" } }, required: ["id", "question", "options", "pick"] },
      },
      questions: {
        type: "array",
        description: "ONLY when the instructions require the student's own experiences, reflection, situation or opinions (journals, reflections, application sections): what only they know, plain friendly wording, one per needed situation, at most 6. Empty for research papers, briefs, reports, analyses and problem sets that don't ask about the student.",
        items: { type: "object", properties: { id: { type: "string" }, question: { type: "string" }, hint: { type: "string", description: "What a good answer includes, e.g. 'what happened, who was involved, what you did'." }, part: { type: "string", description: "Which part it's for, or 'all'." } }, required: ["id", "question", "hint", "part"] },
      },
      checks: { type: "array", items: { type: "string" }, description: "Each requirement as a short checklist line (to verify the finished work)." },
      ai_policy: { type: "string", description: "What the material says about AI use, quoted briefly. Empty if nothing." },
      textbooks: {
        type: "array",
        description: "The course's required textbooks or assigned readings named in the material, so they can be cited. Empty if none are named. Never invent details that aren't given.",
        items: {
          type: "object",
          properties: {
            reference: { type: "string", description: "The full reference-list entry in the assignment's style, using only details in the material (authors, year, title, edition, publisher)." },
            author_last_names: { type: "array", items: { type: "string" } },
            year: { type: "number" },
          },
          required: ["reference", "author_last_names"],
        },
      },
    },
    required: ["title", "style", "voice", "total_words", "part_headings", "source_rule", "choices", "questions", "checks", "ai_policy", "textbooks"],
  },
};

const num = (x: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(x));
  return isFinite(n) && n >= lo ? Math.min(hi, n) : d;
};
/** Lists sometimes come back as JSON text instead of a list: accept both. (pure) */
export function arr(x: unknown): Record<string, unknown>[] {
  if (Array.isArray(x)) return x as Record<string, unknown>[];
  if (typeof x === "string") {
    try {
      const v = JSON.parse(x);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}
const str = (x: unknown, n = 400) => (typeof x === "string" ? x.trim().slice(0, n) : "");
/** Textbook surnames and year, read from the printed APA reference (pure). Names in the AI's own fields can come back
 *  as "Hitt, M. A." or one joined string, which made every textbook citation "not in the reference list". */
const INITIALS = /\s*(?:\p{Lu}\.\s*-?\s*)+/gu;
export function surnamesFromReference(reference: string): string[] | null {
  const m = /\((\d{4})[a-z]?\)/.exec(reference);
  const block = (m ? reference.slice(0, m.index) : "").trim();
  if (!block) return null;
  const names: string[] = [];
  const re = /(\p{L}[\p{L}'\u2019\- ]*?),\s*(?:\p{Lu}\.\s*-?\s*)+/gu;
  let hit: RegExpExecArray | null;
  while ((hit = re.exec(block))) {
    if (!names.length && hit.index !== 0) return null; // the block must start with an author, not a title
    names.push(hit[1].replace(/^(?:and|&)\s+/i, "").trim());
  }
  return names.filter(Boolean).length ? names : null;
}
/** Plain surnames from the AI's list: drop initials, split joined strings on "&", "and", ";" and commas. (pure) */
export function cleanSurnames(list: unknown[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    for (const piece of item.split(/\s*(?:&|;|\band\b)\s*/i))
      for (const n of piece.replace(INITIALS, " ").split(",")) {
        const name = n.trim().replace(/\s+et al\.?$/i, "");
        if (name) out.push(name);
      }
  }
  return out;
}
const validYear = (x: unknown) => {
  const n = Math.round(Number(x));
  return isFinite(n) && n >= 1900 && n <= 2100 ? n : undefined;
};
/** The 4-digit year of the reference's first "(YYYY)"; "(6th ed.)" is not a year. */
const yearFromReference = (reference: string) => {
  const m = /\((\d{4})[a-z]?\)/.exec(reference);
  return m ? validYear(m[1]) : undefined;
};
/** The model's source_rule (an object, or JSON text) as a clean rule; anything unreadable is the empty rule. (pure) */
function readSourceRule(x: unknown): Spec["sourceRule"] {
  const sr = ((typeof x === "string" ? (() => { try { return JSON.parse(x); } catch { return {}; } })() : x) || {}) as Record<string, unknown>;
  return { minTotal: num(sr.min_total, 0, 60, 0), perPart: num(sr.per_part, 0, 10, 0), scholarly: !!sr.scholarly, notCounted: str(sr.not_counted, 200) };
}
/** True only for the all-empty rule: nothing was read from the brief. (pure) */
export function sourceRuleUnread(sr: Spec["sourceRule"]): boolean {
  return sr.minTotal === 0 && sr.perPart === 0 && !sr.scholarly && sr.notCounted === "";
}
const SRC_NOUN = "(?:sources?|references?|articles?|citations?|(?:peer[- ]reviewed|scholarly)(?:\\s+works?)?)";
const SRC_NUM = "(?<![\\d,.])(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?![\\d,])";
const SRC_CUE = "(?:at\\s+least|(?:not|no)\\s+fewer\\s+than|minimum(?:\\s+of)?|min\\.?|must\\s+(?:include|cite|use|have)|required?)";
const SRC_UNIT = /\b(?:pages?|words?|paragraphs?|points?|minutes?|hours?|days?|slides?|lines?|sentences?)\b/i;
const SRC_MOD = "(?:qualifying|distinct|scholarly|peer[- ]reviewed|academic|outside|credible|different|separate|unique|additional|external|primary|secondary)";
const SRC_PATTERNS = [
  new RegExp(`${SRC_CUE}\\s+(${SRC_NUM})\\b([^.;\\n]{0,60}?)\\b${SRC_NOUN}\\b`, "gi"), // at least 5 ... sources
  new RegExp(`\\b${SRC_NOUN}\\b([^.;\\n]{0,60}?)${SRC_CUE}\\s+(${SRC_NUM})\\b(?!\\s*${SRC_UNIT.source})`, "gi"), // sources (minimum 5)
  new RegExp(`(${SRC_NUM})\\b((?:[\\s-]+${SRC_MOD})*)\\s+${SRC_NOUN}\\b`, "i"), // 5 scholarly sources (no g flag: it is used with .test(), which would keep state between calls)
];
/** Does the brief itself state a source COUNT (a minimum or required number tied to sources)? A count of pages,
 *  words and the like, or "a source or two", is not one. (pure) */
export function statesSourceMinimum(brief: string): boolean {
  if (!brief) return false;
  const [a, b, c] = SRC_PATTERNS;
  for (const m of brief.matchAll(a)) if (!SRC_UNIT.test(m[2])) return true;
  for (const m of brief.matchAll(b)) if (!SRC_UNIT.test(m[1])) return true;
  return c.test(brief);
}

/** Clean what the model returned into a usable spec. Parts' words add up to the total. (pure) */
export function cleanSpec(raw: Record<string, unknown>): Spec {
  const parts = arr(raw.parts).slice(0, 14).map((p: Record<string, unknown>) => ({
    heading: str(p.heading, 120) || "Section",
    goal: str(p.goal, 500),
    words: num(p.words, 50, 4000, 300),
    components: (Array.isArray(p.components) ? p.components : arr(p.components)).map((c) => str(c, 400)).filter(Boolean).slice(0, 8),
    sources: num(p.sources, 0, 10, 0),
    experience: !!p.experience,
  }))
    // the reference list (and a title page) are made by Milo, not written as parts
    // ("References (APA)" too: a part made of the list once failed the bench as "needs more sources", JAK-12)
    .filter((p) => !/^(references?|works cited|bibliography|reference list|references? (?:list|page)|works cited (?:list|page)|citations|title page|cover page)$/i.test(p.heading.replace(/^(part|section)\s*\d+\s*[:.-]\s*/i, "").replace(/\s*\([^)]*\)\s*/g, " ").trim()));
  const sum = parts.reduce((n, p) => n + p.words, 0);
  const total = num(raw.total_words, 100, 15000, sum || 800);
  // the parts' own lengths (worked out from "three pages each") win; a stated total only ever stretches short parts
  if (parts.length && sum && sum < total * 0.85) for (const p of parts) p.words = Math.max(60, Math.round((p.words / sum) * total));
  const style = (["APA", "MLA", "Chicago"] as const).includes(raw.style as never) ? (raw.style as Spec["style"]) : "APA";
  return {
    title: str(raw.title, 160) || "Assignment",
    style,
    voice: str(raw.voice, 200),
    totalWords: parts.length ? parts.reduce((n, p) => n + p.words, 0) : total,
    parts,
    sourceRule: readSourceRule(raw.source_rule),
    choices: arr(raw.choices)
      .map((c: Record<string, unknown>, i) => ({ id: str(c.id, 40) || `c${i}`, question: str(c.question, 200), options: (Array.isArray(c.options) ? c.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 24), pick: num(c.pick, 1, 12, 1) }))
      .filter((c) => c.question && c.options.length)
      .slice(0, 4),
    questions: arr(raw.questions)
      .map((q: Record<string, unknown>, i) => ({ id: str(q.id, 40) || `q${i}`, question: str(q.question, 300), hint: str(q.hint, 200), part: str(q.part, 120) || "all" }))
      .filter((q) => q.question)
      .slice(0, 8),
    checks: (Array.isArray(raw.checks) ? raw.checks : arr(raw.checks)).map((c) => str(c, 200)).filter(Boolean).slice(0, 14),
    aiPolicy: str(raw.ai_policy, 400),
    textbooks: arr(raw.textbooks)
      .map((b: Record<string, unknown>) => {
        const reference = str(b.reference, 300);
        const aiNames = cleanSurnames(Array.isArray(b.author_last_names) ? b.author_last_names : arr(b.author_last_names));
        // the printed reference is the truth; the AI's fields are only a fallback (an entry with no AI names is dropped as before)
        const names = aiNames.length ? (surnamesFromReference(reference) ?? aiNames) : [];
        return { reference, names: names.map((n) => str(n, 60)).filter(Boolean).slice(0, 6), year: yearFromReference(reference) ?? validYear(b.year) };
      })
      .filter((b) => b.reference && b.names.length)
      .slice(0, 6),
  };
}

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30 };
/**
 * The total source minimum and the peer-review rule the instructions state in plain words ("at least 12 distinct
 * qualifying sources", "a minimum of five scholarly articles"). Per-part counts ("2 sources per topic") are not a
 * total. Only sentences that state a minimum are read. (pure)
 */
export function statedSourceRule(brief: string): { minTotal: number; scholarly: boolean } {
  let minTotal = 0, scholarly = false;
  const MIN = /\b(?:at least|a minimum of|minimum of|no fewer than)\s+(\d{1,2}|[a-z]+)\s+((?:[a-z][a-z-]*\s+){0,3}?)(?:sources|references|articles|citations)\b(?!\s+(?:per|for each|in each|each|for every|in every|from each)\b)/gi;
  for (const sentence of String(brief || "").split(/(?<=[.!?;\n])\s+/)) {
    if (!/\b(?:at least|a minimum of|minimum of|no fewer than)\b/i.test(sentence)) continue;
    if (/(?<!non-|non |not )\b(?:peer[- ]reviewed|scholarly)\b/i.test(sentence) && /\b(?:sources|references|articles|journals?)\b/i.test(sentence)) scholarly = true;
    for (const m of sentence.matchAll(MIN)) {
      const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_WORDS[m[1].toLowerCase()] ?? 0;
      if (n > minTotal && n <= 60) minTotal = n;
    }
  }
  return { minTotal, scholarly };
}

/**
 * The spec never asks for fewer sources than the instructions state, and keeps "peer-reviewed" when they say it
 * (Dec 5: a journal that says "at least 12 distinct qualifying sources" came back from the model as 0 sources, not
 * peer-reviewed). Only ever raises. (pure)
 */
export function floorSources(spec: Spec, brief: string): Spec {
  const stated = statedSourceRule(brief);
  const sr = spec.sourceRule;
  if (stated.minTotal <= sr.minTotal && (!stated.scholarly || sr.scholarly)) return spec;
  return { ...spec, sourceRule: { ...sr, minTotal: Math.max(sr.minTotal, stated.minTotal), scholarly: sr.scholarly || stated.scholarly } };
}

const PARTS_TOOL = {
  name: "assignment_parts",
  description: "Each required part in detail.",
  input_schema: {
    type: "object",
    properties: {
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            heading: { type: "string" },
            goal: { type: "string", description: "What this part must do, one sentence." },
            words: { type: "number" },
            structure: { type: "string", description: "The required structure inside this part with any weights, separated by ' | ', e.g. 'Frame and explain (about 25%): define, theory, distinguish, management question | Synthesize research (about 35%): ... | Apply and test (about 40%): ...'. Empty if none." },
            sources: { type: "number", description: "Minimum sources this part must cite." },
            experience: { type: "boolean", description: "Needs the student's own real experience/situation?" },
          },
          required: ["heading", "goal", "words", "structure", "sources", "experience"],
        },
      },
    },
    required: ["parts"],
  },
};
export let lastSpecError = "";
export async function buildSpec(brief: string): Promise<Spec | null> {
  const askSpec = () => callTool<Record<string, unknown>>(
    {
      model: models.smart(),
      max_tokens: 16000,
      system: `${persona()}\nYou read a college assignment's full instructions (from the course site, attached prompt and syllabus) and write down EXACTLY what it requires. Follow the instructions literally: every part, count, length, structure, percentage, source rule and format detail they state. Never shrink or simplify the work. When they say to choose from the assigned reading/topics, list the real options from the material. Ask the student only for what only they know.`,
      tools: [SPEC_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: brief.slice(0, 40000) }],
    },
    SPEC_TOOL.name
  ).catch((e) => ({ ok: false as const, text: (e as Error).message }));
  const r = await askSpec();
  if (!r.ok) {
    lastSpecError = r.text.slice(0, 300);
    bb("assignment", "spec_failed", { error: lastSpecError });
    return null;
  }
  // the source rule sometimes comes back empty though the brief states a count: ask once more, take only its source_rule
  if (sourceRuleUnread(readSourceRule(r.data.source_rule)) && statesSourceMinimum(brief)) {
    const retry = await askSpec();
    const sr = retry.ok ? readSourceRule(retry.data.source_rule) : null;
    const fixed = !!sr && (sr.minTotal > 0 || sr.perPart > 0);
    if (fixed && retry.ok) r.data.source_rule = retry.data.source_rule;
    bb("assignment", "spec_source_rule_retry", { fixed });
  }
  // the parts in detail, as their own smaller step (one big nested answer came back garbled on long assignments)
  const heads = (Array.isArray(r.data.part_headings) ? r.data.part_headings : arr(r.data.part_headings)).map((h) => String(h)).filter(Boolean);
  const pr = await callTool<Record<string, unknown>>(
    {
      model: models.smart(),
      max_tokens: 12000,
      system: `${persona()}\nDetail each required part of a college assignment exactly as its instructions say: same parts, same order, every structure element and weight, real lengths (pages x 275 words).`,
      tools: [PARTS_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: `${brief.slice(0, 40000)}\n\nThe required parts, in order:\n${heads.map((h, i) => `${i + 1}. ${h}`).join("\n")}\nTotal length: about ${r.data.total_words} words.` }],
    },
    PARTS_TOOL.name
  ).catch((e) => ({ ok: false as const, text: (e as Error).message }));
  if (!pr.ok) {
    lastSpecError = `parts: ${pr.text.slice(0, 280)}`;
    bb("assignment", "spec_failed", { error: lastSpecError });
    return null;
  }
  const parts = arr(pr.data.parts).map((p) => ({ ...p, components: typeof p.structure === "string" ? (p.structure as string).split(/\s*\|\s*/).filter(Boolean) : p.components }));
  const model = cleanSpec({ ...r.data, parts });
  const s = floorSources(model, brief);
  if (s !== model) bb("assignment", "spec_sources_floor", { from: model.sourceRule.minTotal, to: s.sourceRule.minTotal, scholarly: s.sourceRule.scholarly });
  if (!s.parts.length) lastSpecError = `no parts in the answer (headings: ${heads.length}, parts: ${typeof pr.data.parts})`;
  bb("assignment", "spec", { parts: s.parts.length, words: s.totalWords, minSources: s.sourceRule.minTotal, choices: s.choices.length, questions: s.questions.length, style: s.style });
  return s.parts.length ? s : null;
}

export type Written = { heading: string; words: number; sources: number; placeholders: number; steps?: number };
/** Did the finished work meet the spec? One line per requirement, true when met. (pure) */
export function complianceOf(spec: Spec, done: Written[], distinctSources: number): { ok: boolean; label: string }[] {
  const out: { ok: boolean; label: string }[] = [];
  out.push({ ok: done.length >= spec.parts.length, label: `${done.length} of ${spec.parts.length} parts` });
  const total = done.reduce((n, d) => n + d.words, 0);
  out.push({ ok: total >= spec.totalWords * 0.9, label: `${total.toLocaleString()} words (needs about ${spec.totalWords.toLocaleString()})` });
  const short = done.filter((d, i) => spec.parts[i] && d.words < spec.parts[i].words * 0.85);
  if (short.length) out.push({ ok: false, label: `Short: ${short.map((d) => d.heading).join(", ")}` });
  if (spec.sourceRule.minTotal) out.push({ ok: distinctSources >= spec.sourceRule.minTotal, label: `${distinctSources} ${spec.sourceRule.scholarly ? "peer-reviewed " : ""}sources (needs ${spec.sourceRule.minTotal}+)` });
  const thin = done.filter((d, i) => spec.parts[i] && d.sources < spec.parts[i].sources);
  if (thin.length) out.push({ ok: false, label: `Needs more sources: ${thin.map((d) => d.heading).join(", ")}` });
  const holes = done.reduce((n, d) => n + d.placeholders, 0);
  if (holes) out.push({ ok: false, label: `${holes} spot${holes > 1 ? "s" : ""} marked for your own example` });
  const steps = done.reduce((n, d) => n + (d.steps ?? 0), 0);
  if (steps) out.push({ ok: false, label: `${steps} research step${steps > 1 ? "s" : ""} highlighted: keep each only if it's true` });
  return out;
}
