// "Milo got this wrong" reports -> draft regression cases, one per mistake (duplicates grouped).
//   npm run reports:tests -- --file reports.json        (an export of wrong_reports rows)
//   npm run reports:tests -- --test-copy [--mark]       (new rows from the Supabase TEST copy; --mark sets them 'drafted')
// Writes evals/regressions/drafts/<suite>/wr-<key>.json (git-ignored: drafts hold real, masked student words),
// status "needs_review". A draft never gates; see the runbook ("Milo got this wrong" reports) for the review step.
// Never reads live: --test-copy uses the same guard as the test reset (tools/supabaseTarget.ts refuses live).
// Prints one summary line starting with "REPORTS->TESTS " (JSON) for the nightly supervisor.
import fs from "node:fs";
import path from "node:path";
import { draftFor, groupReports, mergeDraft, parseExport, type Draft, type ReportRow } from "../evals/regressions/convert";
import { requireTestWriteTarget } from "./supabaseTarget";

const COLS = "id,created_at,student_text,milo_text,correction,feature,app_version,fingerprint";

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? "") : null;
}

async function fromTestCopy(): Promise<{ rows: ReportRow[]; mark: (ids: string[]) => Promise<void> }> {
  const t = requireTestWriteTarget();
  const headers = { apikey: t.serviceKey, Authorization: `Bearer ${t.serviceKey}`, "content-type": "application/json" };
  const res = await fetch(`${t.url}/rest/v1/wrong_reports?status=eq.new&select=${COLS}&order=created_at.asc&limit=500`, { headers });
  if (!res.ok) throw new Error(`read wrong_reports -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  const rows = (await res.json()) as ReportRow[];
  return {
    rows,
    mark: async (ids) => {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const r = await fetch(`${t.url}/rest/v1/wrong_reports?id=in.(${chunk.join(",")})`, { method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify({ status: "drafted" }) });
        if (!r.ok) throw new Error(`mark drafted -> ${r.status}`);
      }
    },
  };
}

/** Write (or merge into) one draft file per group. Returns what happened. */
export function writeDrafts(rows: ReportRow[], outDir: string): { created: string[]; updated: string[]; drafts: Draft[] } {
  const created: string[] = [];
  const updated: string[] = [];
  const drafts: Draft[] = [];
  for (const g of groupReports(rows)) {
    const d = draftFor(g);
    const dir = path.join(outDir, d.suite);
    const file = path.join(dir, `${d.id}.json`);
    fs.mkdirSync(dir, { recursive: true });
    // one open file handle for read + write (no check-then-write race)
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
    try {
      const had = fs.readFileSync(fd, "utf8");
      const next = had.trim() ? mergeDraft(JSON.parse(had) as Draft, d) : d;
      fs.ftruncateSync(fd, 0);
      fs.writeSync(fd, JSON.stringify(next, null, 2) + "\n", 0);
      (had.trim() ? updated : created).push(file);
      drafts.push(next);
    } finally {
      fs.closeSync(fd);
    }
  }
  return { created, updated, drafts };
}

async function main() {
  const out = arg("--out") || path.join(__dirname, "..", "evals", "regressions", "drafts");
  const file = arg("--file");
  let rows: ReportRow[];
  let mark: ((ids: string[]) => Promise<void>) | null = null;
  if (file) rows = parseExport(fs.readFileSync(file, "utf8"));
  else if (process.argv.includes("--test-copy")) ({ rows, mark } = await fromTestCopy());
  else throw new Error("say where the reports come from: --file <export.json> or --test-copy");
  const r = writeDrafts(rows, out);
  if (mark && process.argv.includes("--mark")) await mark(r.drafts.flatMap((d) => d.reports));
  for (const f of r.created) console.log(`  new draft   ${path.relative(process.cwd(), f)}`);
  for (const f of r.updated) console.log(`  more reports ${path.relative(process.cwd(), f)}`);
  const bySuite: Record<string, number> = {};
  for (const d of r.drafts) bySuite[d.suite] = (bySuite[d.suite] ?? 0) + 1;
  console.log(`REPORTS->TESTS ${JSON.stringify({ reports: rows.length, mistakes: r.drafts.length, created: r.created.length, updated: r.updated.length, bySuite, needsReview: r.drafts.length })}`);
}

if (!process.env.VITEST) {
  main().catch((e) => {
    console.error(`[reports-to-tests] ${(e as Error).message}`);
    process.exit(1);
  });
}
