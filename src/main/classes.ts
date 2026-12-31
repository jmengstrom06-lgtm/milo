// Your classes. Every Kit app tailors itself to the class you're working on: a stats class gets
// data sets and histograms, an English class gets thesis practice and plot diagrams, and so on.

import { app } from "electron";
import path from "node:path";
import { callTool, persona, type ApiErr, type ApiOk } from "./brain";
import { resolveClass } from "./classResolve";
import { readSafe, writeSafe } from "./safeFile";
import { nowId } from "./classMerge";
import { COLORS, SUBJECT_WORDS, type Subject } from "./subjects";
export { COLORS, SUBJECT_WORDS, type Subject };

export type Klass = { id: string; name: string; code: string; subject: Subject; color: string };
/** edited, gone: when each class was last changed here, and what was removed here; off: every removed one; aka: ids that are another class's now (classMerge.ts). */
type Store = { classes: Klass[]; active: string | null; updated?: number; edited?: Record<string, number>; gone?: Record<string, number>; aka?: Record<string, string>; off?: string[] };
/** The most a list ever holds. MAX_CLASSES is for adding: two devices' lists together can be longer, and nothing is let go for that. */
const KEPT = 100;
/** The time, by the server's clock when it is known (main.ts): the last rename wins, whatever a Mac's own clock says. */
let clock = () => Date.now();
export const setClassClock = (f: () => number) => void (clock = f);
// sync: told when the class list changes (not when you just switch classes)
const listeners: (() => void)[] = [];
export const onClassesChange = (fn: () => void) => listeners.push(fn);
// the kept class files: told of every change of the list, also one that came from another Mac
const savedListeners: (() => void)[] = [];
export const onClassesSaved = (fn: () => void) => savedListeners.push(fn);

export const SUBJECTS: Subject[] = ["math", "stats", "science", "english", "history", "language", "cs", "business", "arts", "other"];

const file = () => path.join(app.getPath("userData"), "classes.json");
export function loadClasses(): Store {
  const s = readSafe<Store>(file);
  return s ? { classes: Array.isArray(s.classes) ? s.classes : [], active: s.active ?? null, updated: Number(s.updated) || 0, ...(s.edited ? { edited: s.edited } : {}), ...(s.gone ? { gone: s.gone } : {}), ...(s.aka ? { aka: s.aka } : {}), ...(Array.isArray(s.off) ? { off: s.off } : {}) } : { classes: [], active: null };
}
export function saveClasses(s: Store, fromSync?: number) {
  const before = loadClasses(), had = new Set<string>();
  const clean: Store = {
    classes: s.classes.slice(0, KEPT).map((c, i) => ({
      id: nowId(before.aka, String(c.id || `c${Date.now().toString(36)}${i}`)),
      name: String(c.name || "").slice(0, 80),
      code: String(c.code || "").slice(0, 24),
      subject: SUBJECTS.includes(c.subject) ? c.subject : "other",
      color: c.color || COLORS[i % COLORS.length],
    })).filter((c) => c.name.trim() && !had.has(c.id) && had.add(c.id)),
    active: s.active && nowId(before.aka, s.active),
  };
  if (clean.active && !clean.classes.some((c) => c.id === clean.active)) clean.active = null;
  // the list itself changed (not just which class is on): stamp it, so the newest list wins across your Macs
  const changed = JSON.stringify(before.classes) !== JSON.stringify(clean.classes);
  clean.updated = fromSync ?? (changed ? Date.now() : before.updated ?? 0);
  if (fromSync !== undefined) Object.assign(clean, { edited: s.edited ?? {}, gone: s.gone ?? {}, aka: s.aka ?? before.aka ?? {}, off: s.off ?? before.off ?? [] });
  else {
    // when each was changed, and what was taken off, so another device can tell (classMerge.ts)
    const was = new Map(before.classes.map((c) => [c.id, c])), at = clock();
    clean.edited = Object.fromEntries(clean.classes.map((c) => { const w = was.get(c.id), t = before.edited?.[c.id] ?? before.updated ?? 0; return [c.id, w && JSON.stringify([w.name, w.code, w.subject, w.color]) === JSON.stringify([c.name, c.code, c.subject, c.color]) ? t : Math.max(at, t + 1)]; }));
    clean.gone = { ...before.gone, ...Object.fromEntries(before.classes.filter((c) => !had.has(c.id)).map((c) => [c.id, at])) };
    for (const id of had) delete clean.gone[id];
    clean.aka = before.aka ?? {};
    clean.off = before.off ?? [];
  }
  try {
    writeSafe(file(), JSON.stringify(clean, null, 1));
  } catch {
    /* ignore */
  }
  if (changed && fromSync === undefined) for (const fn of listeners) fn();
  if (changed) for (const fn of savedListeners) fn();
  return clean;
}


/** Topics that clearly belong to one subject ("quiz me on z-scores" is stats even with English open). */
export const TOPIC_WORDS: Partial<Record<Subject, RegExp>> = {
  stats: /\b(z[- ]?scores?|t[- ]?tests?|p[- ]?values?|standard deviation|variance|regression|correlation|normal (curve|distribution)|confidence intervals?|hypothesis test(s|ing)?|sampling distributions?|binomial|chi[- ]?square|anova|percentiles?|box ?plots?|histograms?)\b/i,
  math: /\b(derivatives?|integrals?|limits?|polynomials?|quadratic|logarithms?|matrices|matrix|vectors?|sine|cosine|equations?)\b/i,
  science: /\b(cells?|enzymes?|dna|rna|mitosis|meiosis|photosynthesis|atoms?|molecules?|moles?|reactions?|plate tectonics|rocks?|minerals?|newton|velocity|acceleration|evolution|ecosystems?)\b/i,
  english: /\b(thesis|metaphor|symbolism|themes?|narrator|poems?|novel|mla|rhetorical|literary devices?)\b/i,
  history: /\b(civil war|revolution|constitution|amendments?|empire|treaty|world war|cold war|supreme court|federalism)\b/i,
  business: /\b(supply and demand|elasticity|gdp|inflation|break[- ]even|balance sheet|marketing mix|opportunity cost)\b/i,
  cs: /\b(recursion|big[- ]?o|linked lists?|arrays?|binary search|algorithms?|loops?)\b/i,
};

/** Which class is this request about? An explicit mention wins, otherwise the active class. */
/** Only a class the text actually names (code, name, or subject + "class"); never falls back to the active class. */
export function classNamed(text: string): Klass | null {
  const s = loadClasses();
  const r = resolveClass(text, s.classes.map(asResolvable));
  if (r.course) return r.course.k;
  if (r.ambiguous) return null;
  // a subject word for an oddly named class, only as a short answer ("bio", "my stats one"), one class of that subject
  if (text.trim().split(/\s+/).length > 4) return null;
  const hits = s.classes.filter((c) => c.subject !== "other" && SUBJECT_WORDS[c.subject].test(text.toLowerCase()));
  return hits.length === 1 ? hits[0] : null;
}
/** Milo's own class list in the resolver's shape (the code's letters are the department). */
const asResolvable = (k: Klass) => ({ id: k.id, name: k.name, short: k.name, code: k.code, subject: (k.code.match(/^\s*([A-Za-z]{2,5})\s*-?\s*\d/) ?? [])[1] ?? "", k });
export const classById = (id: string | null): Klass | null => {
  if (!id) return null;
  const s = loadClasses(), now = nowId(s.aka, id);
  return s.classes.find((c) => c.id === now) ?? null;
};

export function classFor(request: string): Klass | null {
  const s = loadClasses();
  const t = request.toLowerCase();
  // named in any words (the one resolver every feature uses)
  const r = resolveClass(request, s.classes.map(asResolvable));
  if (r.course) return r.course.k;
  if (!r.ambiguous) {
    // "<subject> class" for an oddly named class (one class of that subject)
    const hits = s.classes.filter((c) => c.subject !== "other" && SUBJECT_WORDS[c.subject].test(t) && /\b(class|course)\b/.test(t));
    if (hits.length === 1) return hits[0];
    // the topic itself says which class (only if exactly one of their classes is that subject)
    for (const subj of Object.keys(TOPIC_WORDS) as Subject[]) {
      if (!TOPIC_WORDS[subj]!.test(t)) continue;
      const hits = s.classes.filter((c) => c.subject === subj);
      if (hits.length === 1) return hits[0];
    }
  }
  return s.classes.find((c) => c.id === s.active) ?? null;
}

const GUIDE: Record<Subject, string> = {
  stats:
    "Statistics class: use real-feeling data sets (test scores, heights, survey results, sports stats), proper notation (x̄, s, μ, σ, p̂, z, t), and show calculator-free steps. Histograms, box plots, normal curves and scatter plots are the natural visuals.",
  math:
    "Math class: precise notation in $...$, exam-style problems with every algebra step, graphs of functions when they help.",
  science:
    "Science class: labeled diagrams (cells, organs, molecules, forces, circuits), units and significant figures in every number, lab-style data tables with units in the column names.",
  english:
    "English/writing class: NO math. Think close reading, thesis statements, claims and evidence, literary devices, grammar, MLA citations, vocabulary. Visuals are plot diagrams, essay outline maps, character maps and argument maps. Tables are source trackers, quote logs with page numbers and reading logs.",
  history:
    "History/social science class: dates, causes and effects, key people, primary source analysis, compare and contrast. Visuals are timelines, cause-and-effect chains and maps. Tables are timelines and comparison charts.",
  language:
    "Foreign language class: vocabulary with translations, verb conjugation tables, short sentences to translate both ways, common phrases. Keep the target language accurate, with accents.",
  cs: "Computer science class: short code snippets in monospace, tracing exercises (what does this print?), big-O, data structures. Visuals are flowcharts and memory/data-structure diagrams.",
  business:
    "Business/economics class: realistic numbers in dollars, supply and demand, elasticity, break-even, financial ratios, budgets. Graphs are supply/demand curves, cost curves and bar/line charts of money over time.",
  arts: "Arts class: terms, movements, artists, techniques, analysis vocabulary. Visuals are labeled diagrams and timelines.",
  other: "",
};

export function classLine(c: Klass | null): string {
  if (!c) return "";
  return `\nThe student is working on their class "${c.code ? `${c.code} ` : ""}${c.name}". Tailor everything to it. ${GUIDE[c.subject]}`;
}

/** "My classes are stats, English comp, bio, US history and Spanish" (or a D2L course list) -> classes. */
export async function parseClasses(text: string): Promise<ApiOk<{ classes: { name: string; code: string; subject: Subject }[]; say: string }> | ApiErr> {
  return callTool(
    {
      what: "classes",
      max_tokens: 1000,
      model: process.env.MILO_FAST_MODEL || "claude-haiku-5-5",
      system: `${persona()}
Pull the student's classes out of the text (up to 7). name = a clean readable course name ("Elementary Statistics", "English Composition"); code = the course code if one is given (like "STAT 2023"), else "". subject = the best fit from: ${SUBJECTS.join(", ")}. say = one short sentence confirming them.`,
      tools: [
        {
          name: "classes",
          description: "The student's classes.",
          input_schema: {
            type: "object",
            properties: {
              classes: {
                type: "array",
                items: {
                  type: "object",
                  properties: { name: { type: "string" }, code: { type: "string" }, subject: { type: "string", enum: SUBJECTS } },
                  required: ["name", "subject"],
                },
              },
              say: { type: "string" },
            },
            required: ["classes", "say"],
          },
        },
      ],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: text.slice(0, 8000) }],
    },
    "classes"
  );
}
