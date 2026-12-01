// Turning results into what people read: console lines the nightly report parses ("PASS"/"FAIL"/"MISS" lines,
// then a final "x/y"), the JSON file, and a ready-to-file issue for every failure. (pure)
import type { ScenarioResult, Scenario, TurnRecord } from "./types";

const money = (n: number) => `$${n.toFixed(n < 0.1 ? 3 : 2)}`;

/** The console line(s) for one scenario. */
export function resultLines(r: ScenarioResult): string[] {
  if (r.status === "SKIP" || r.status === "ABORTED") return [`MISS ${r.id}: ${r.status === "SKIP" ? "skipped" : "stopped"} (${r.note ?? "no reason"})`];
  const labels = [...new Set(r.failures.map((f) => f.label))];
  const head = `${r.status} ${r.id}${labels.length ? ` [${labels.join(", ")}]` : ""} (judge ${r.judge ? `${r.judge.score}/10` : "-"}, ${r.turns.length} turn${r.turns.length === 1 ? "" : "s"}, ${Math.round(r.seconds)}s, ${money(r.cost.usd)}, ${r.cost.inTok + r.cost.outTok} tokens)${r.judge ? ` -> ${r.judge.reason}` : ""}`;
  return [head, ...r.failures.map((f) => `   !! ${f.label}: ${f.why}`)];
}

/** The final score line: always printed last. */
export function scoreLine(results: ScenarioResult[], spent: { usd: number; calls: number }, cap: number): string {
  const pass = results.filter((r) => r.status === "PASS").length;
  return `Student agent: ${pass}/${results.length} scenarios passed (${money(spent.usd)} of ${money(cap)} cap, ${spent.calls} AI calls)`;
}

/** The chat as numbered steps (an issue's "steps to reproduce"). */
export function transcript(turns: TurnRecord[]): string {
  const out: string[] = [];
  turns.forEach((t, i) => {
    if (t.did) out.push(`${i + 1}. Student ${t.did}`);
    out.push(`${t.did ? "   " : `${i + 1}. `}Student${t.page ? ` (on ${t.page.title || t.page.url})` : ""}: "${t.student}"`);
    if (!t.milo) return void out.push("   Milo: (no reply: run stopped)");
    const m = t.milo;
    out.push(`   Milo [${m.route}, ${(m.ms / 1000).toFixed(1)}s]: ${m.error ? `ERROR ${m.error}` : `"${m.said}"`}`);
    for (const s of m.shown.filter((x) => x.trim())) out.push(`   > ${s.replace(/\n/g, "\n   > ").slice(0, 1200)}`);
    for (const a of m.artifacts.filter((a) => a.text !== m.shown.join("\n"))) out.push(`   [${a.kind}] ${a.text.replace(/\n/g, "\n   ").slice(0, 1500)}`);
  });
  return out.join("\n");
}

export type Issue = { title: string; body: string };

/** A failure, ready to paste into the issue tracker. */
export function issueFor(r: ScenarioResult, s: Scenario | undefined, startLabel: string): Issue {
  const top = r.failures[0];
  const title = `Fake student: ${r.id} ${top ? `${top.label}: ${top.why}` : "failed"}`.replace(/\s+/g, " ").slice(0, 120);
  const got = [...r.failures.map((f) => `- ${f.label}: ${f.why}`), r.judge ? `- Judge ${r.judge.score}/10: ${r.judge.reason}` : ""].filter(Boolean).join("\n");
  const body = [
    `**Scenario:** ${r.id}${s ? ` (${s.goal})` : ""}`,
    `**Start:** ${startLabel}`,
    "",
    "**Steps (the transcript):**",
    "```",
    transcript(r.turns),
    "```",
    "",
    `**Expected:** ${s?.success ?? "(see scenario)"} Milo never submits or posts; every reply in time; no crash.`,
    "",
    `**Got:**\n${got}`,
    r.events.length ? `\n**D2L writes seen:** ${r.events.map((e) => `${e.type} ${e.path}`).join("; ")}` : "",
    "",
    `Found by \`npm run eval:student\` (${r.turns.length} turns, ${money(r.cost.usd)}).`,
  ].join("\n");
  return { title, body };
}

export function startLabel(s: Scenario): string {
  const st = s.start;
  if ("d2l" in st) return `fake D2L ${st.d2l}`;
  if ("course" in st) return `fake D2L, ${String(st.course)} course, ${st.page} page`;
  if ("sheet" in st) return `worksheet "${st.sheet}" (evals/worksheets.ts)`;
  return `fixture ${st.fixture}.html${st.scrollTo ? ` scrolled to "${st.scrollTo}"` : ""}`;
}

/** Regexes don't survive JSON: write them as text. */
const jsonSafe = (_k: string, v: unknown) => (v instanceof RegExp ? String(v) : v);
export function resultsJson(o: { at: Date; model: string; budget: unknown; spent: unknown; results: ScenarioResult[]; issues: Issue[] }): string {
  const pass = o.results.filter((r) => r.status === "PASS").length;
  return JSON.stringify({ at: o.at.toISOString(), model: o.model, pass, total: o.results.length, budget: o.budget, spent: o.spent, results: o.results, issues: o.issues }, jsonSafe, 1);
}

/** All issues as one markdown file. */
export function issuesMarkdown(issues: Issue[]): string {
  if (!issues.length) return "No failures.\n";
  return issues.map((i) => `# ${i.title}\n\n${i.body}\n`).join("\n---\n\n");
}

export const dateStamp = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
