// Writes an assignment to its spec (assignmentSpec.ts), into a Google Doc the student watches fill in:
// every part, at its length and structure, with its own peer-reviewed sources when required, the student's
// real experiences where the work needs them (marked spots for them to fill when they skipped a question:
// never invented), then the reference list and a check against every requirement.

import { callClaude, callTool, persona } from "./brain";
import { log as bb } from "./blackbox";
import { citeLine, type Source as Cite } from "./citations";
import { models } from "./gateway";
import { docsBatch, docsNew } from "./google";
import { countWords, docRequests, mlaDate, type Para } from "./paperFormat";
import { getProfile } from "./profile";
import { scholarly } from "./writing";
import { complianceOf, type Answers, type Spec, type Written } from "./assignmentSpec";
import type { PaperProgress } from "./paper";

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
    const t = Array.isArray(v) ? v.join("; ") : (v ?? "").trim();
    if (t) lines.push(`[${q.part}] ${q.question}\n${t}`);
  }
  return lines.join("\n\n");
}
/** What the student told Milo that belongs in this part. (pure) */
export function experienceFor(spec: Spec, a: Answers, heading: string, i: number): string {
  const h = heading.toLowerCase();
  return spec.questions
    .filter((q) => {
      const p = q.part.toLowerCase();
      return p === "all" || h.includes(p) || p.includes(h) || p.includes(`${i + 1}`) || (spec.parts[i] && p.includes(spec.parts[i].heading.toLowerCase()));
    })
    .map((q) => (Array.isArray(a[q.id]) ? (a[q.id] as string[]).join("; ") : String(a[q.id] ?? "")).trim())
    .filter(Boolean)
    .join("\n\n");
}
/** "Smith", "Smith & Lee", "Smith et al." with the year, for in-text citations. (pure) */
export function citeAs(s: Pick<Cite, "authors" | "year">, style: "APA" | "MLA"): string {
  const last = (n: string) => n.trim().split(/\s+/).pop() ?? n;
  const a = s.authors.map(last);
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
async function sourcesFor(p: Part, need: number, used: Set<string>): Promise<Src[]> {
  const out: Src[] = [];
  for (const q of p.searches) {
    if (out.length >= need) break;
    const found = await scholarly(q, 8).catch(() => []);
    for (const f of found) {
      if (out.length >= need) break;
      const key = (f.doi || f.url || f.title).toLowerCase();
      if (used.has(key) || !f.notes || f.notes.length < 120 || !f.authors.length) continue;
      used.add(key);
      out.push({ ...(f as Cite), notes: f.notes });
    }
  }
  return out;
}

/** One part, at its full length. The model can spend its budget thinking and stop early (Nov 28: parts came back
 *  with 0-133 of 825 words), so: lots of room, and if it comes back short, continue from exactly where it stopped. */
export async function writePartFull(brief: string, spec: Spec, p: Part, i: number, srcs: Src[], experience: string, soFar: string): Promise<string> {
  let text = "";
  for (let round = 0; round < 4 && countWords(text) < p.words * 0.9; round++) {
    const left = Math.max(120, p.words - countWords(text));
    const more = await writePart(brief, spec, p, i, srcs, experience, soFar, text, round === 0 ? Math.max(12000, p.words * 6 + 6000) : 20000, left).catch((e) => {
      bb("assignment", "part_error", { n: i + 1, round, error: (e as Error).message.slice(0, 100) });
      return "";
    });
    if (!more.trim()) continue;
    // a cut-off sentence continues on the same line; a finished paragraph starts a new one
    text = !text ? more.trim() : /[.!?"”)\]]\s*$/.test(text) ? `${text}\n\n${more.trim()}` : `${text} ${more.trim()}`;
    if (round) bb("assignment", "part_continued", { n: i + 1, round, words: countWords(text), target: p.words });
  }
  return text;
}
async function writePart(brief: string, spec: Spec, p: Part, i: number, srcs: Src[], experience: string, soFar: string, sofarPart = "", room = 12000, left = p.words): Promise<string> {
  const style = spec.style === "MLA" ? "MLA" : "APA";
  const list = srcs.map((s, n) => `[${n + 1}] cite as ${citeAs(s, style)}: ${s.title} (${s.container || "journal"}, ${s.year ?? ""})\n    abstract: ${s.notes}`).join("\n");
  const needsMe = p.experience;
  const r = await callClaude({
    model: models.smart(),
    max_tokens: room,
    system: `${persona()}\nYou write ONE part of a college student's assignment, exactly to its instructions, at a strong undergraduate level, ${spec.voice || "clear and specific"}. No headings, no bullet points, no filler or clichés. Paragraphs separated by blank lines. ${sofarPart ? `Length of what you add now: about ${left} words (the whole part must reach ${p.words}).` : `Length: ${Math.round(p.words * 0.95)} to ${Math.round(p.words * 1.08)} words. Write the whole part now, at full length.`}
Required structure for this part (follow it, in this order, with these proportions):
${p.components.map((c) => `- ${c}`).join("\n") || "- (as the goal says)"}
Sources: cite ONLY the sources listed, in ${style} in-text style exactly as shown ("cite as"), only for what their abstracts support. ${srcs.length >= 2 ? "Put them in conversation: compare findings, methods, limits; never one paragraph per article." : ""} Never invent sources, quotes, statistics or page numbers.
${needsMe ? (experience ? `The student's own real experience for this part is below: use it, in first person, faithfully. Don't add events, people or details they didn't give.` : `This part needs the student's own real experience and they haven't given it. NEVER invent one. Where it goes, write a bracketed placeholder paragraph that tells them exactly what to add, starting with "[YOUR EXAMPLE:" and ending with "]", and write everything else around it.`) : "Don't invent personal experiences."}`,
    messages: [
      {
        role: "user",
        content: `The assignment's requirements:\n${brief.slice(0, 6000)}\n\nThis part (${i + 1} of ${spec.parts.length}): ${p.heading}\nGoal: ${p.goal}\n\nSources:\n${list || "(none found: write from the course material and don't cite)"}\n\n${experience ? `The student's experience:\n${experience}\n\n` : ""}The work so far (end):\n${soFar.slice(-1500) || "(nothing yet)"}\n\n${sofarPart ? `What's written of THIS part so far:\n${sofarPart}\n\nContinue it from exactly where it stops (finish a cut-off sentence first), covering the rest of the required structure. Don't repeat anything already written.` : "Write this part now."}`,
      },
    ],
  });
  if (!r.ok) throw new Error(r.text);
  return r.data.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
}

export async function writeToSpec(brief: string, spec: Spec, answers: Answers, opts: { course?: string; name?: string; emit: (p: PaperProgress) => void; aborted?: () => boolean }) {
  const { emit } = opts;
  const t0 = Date.now();
  emit({ stage: "planning", text: "Laying out every part…" });
  const plan = await finalParts(brief, spec, answers);
  emit({ stage: "sources", text: spec.sourceRule.scholarly ? "Finding peer-reviewed research for each part…" : "Finding research for each part…" });
  const used = new Set<string>();
  const perPart: Src[][] = [];
  for (const p of plan.parts) perPart.push(p.sources || spec.sourceRule.perPart ? await sourcesFor(p, Math.max(p.sources, spec.sourceRule.perPart), used) : []);
  const doc = await docsNew(plan.title);
  let at = 1;
  const add = async (paras: Para[]) => {
    const { requests, next } = docRequests(paras, at, spec.style);
    await docsBatch(doc.id, requests);
    at = next;
  };
  const me = getProfile();
  const header: Para[] = spec.style === "MLA" ? [me.name || opts.name, opts.course, mlaDate()].filter(Boolean).map((text) => ({ text: String(text), role: "header" as const })) : [];
  await add([...header, { text: plan.title, role: "title" }]);
  const done: Written[] = [];
  let body = "";
  for (let i = 0; i < plan.parts.length; i++) {
    if (opts.aborted?.()) break;
    const p = plan.parts[i];
    emit({ stage: "writing", text: `Writing part ${i + 1} of ${plan.parts.length}: ${p.heading}`, url: doc.url, step: i + 1, of: plan.parts.length });
    const text = await writePartFull(brief, spec, p, i, perPart[i], experienceFor(spec, answers, p.heading, i), body);
    body += `\n\n${text}`;
    await add([{ text: p.heading, role: "heading" }, ...text.split(/\n\s*\n/).map((x) => ({ text: x.trim(), role: "body" as const }))]);
    done.push({ heading: p.heading, words: countWords(text), sources: perPart[i].filter((s) => text.includes(citeAs(s, spec.style === "MLA" ? "MLA" : "APA").slice(1, 12))).length || perPart[i].length, placeholders: (text.match(/\[YOUR EXAMPLE:/g) ?? []).length });
    bb("assignment", "part", { n: i + 1, words: done[i].words, target: p.words, sources: perPart[i].length, placeholders: done[i].placeholders });
  }
  const all = perPart.flat();
  emit({ stage: "citing", text: "Adding the reference list…", url: doc.url });
  if (all.length) {
    const style = spec.style === "MLA" ? "MLA" : "APA";
    const entries = all.map((s) => citeLine(s, style)).sort((a, b) => a.localeCompare(b));
    await add([{ text: style === "APA" ? "References" : "Works Cited", role: "cited_title" }, ...entries.map((text) => ({ text, role: "cited" as const }))]);
  }
  const checks = complianceOf(spec, done, all.length);
  const words = done.reduce((n, d) => n + d.words, 0);
  bb("assignment", "written", { parts: done.length, words, target: spec.totalWords, sources: all.length, seconds: Math.round((Date.now() - t0) / 1000), met: checks.filter((c) => c.ok).length, of: checks.length });
  emit({ stage: "done", text: "Done", url: doc.url });
  return { url: doc.url, title: plan.title, words, sources: all.length, checks, placeholders: done.reduce((n, d) => n + d.placeholders, 0) };
}
