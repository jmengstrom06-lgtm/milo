// Log miner: reads Milo's black-box logs and finds every place Milo failed, was slow, looped,
// or the student had to repeat themselves. The nightly fixer uses this so every failure becomes a test.
// Pure functions, no file access (the CLI in tools/mine-logs.ts does the reading).

export type LogLine = { t?: string; ms?: number; src: string; ev: string; [k: string]: unknown };

export type Severity = "high" | "medium" | "low";
export type Incident = {
  session: string;
  at: string; // log clock time
  kind: string; // "error" | "frustration" | "loop" | "slow" | "missed_all" | "router_failed" | "needs_you" | "task_failed"
  severity: Severity;
  event: string; // src:ev
  detail: string;
  heard?: string; // what the student said just before
  said?: string; // what Milo said just before
};

export type Signature = { key: string; kind: string; severity: Severity; event: string; detail: string; count: number; sessions: string[]; examples: Incident[] };

const HIGH_ERRORS = new Set(["brain:api_error", "update:error", "update:check_failed", "hands:native_exit", "router:failed", "flux:server_error", "job:stuck"]);
// Things that look like failures but are recoveries or normal.
const BENIGN = /(_retry_ok|_ok$|:extension_disconnected$|:chrome_signed_out$|:native_stopped$|:closed$)/;
const ERRORISH = /(error|failed|fail|timeout|crash|exit|stuck|_miss)$/i;

export function parseLines(text: string): LogLine[] {
  const out: LogLine[] = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    try {
      const o = JSON.parse(raw);
      if (o && typeof o.src === "string" && typeof o.ev === "string") out.push(o);
    } catch {
      /* skip a torn line */
    }
  }
  return out;
}

function str(v: unknown, n = 160): string {
  if (v == null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function detailOf(l: LogLine): string {
  const skip = new Set(["t", "ms", "src", "ev"]);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(l)) {
    if (skip.has(k)) continue;
    parts.push(`${k}=${str(v, 120)}`);
    if (parts.length >= 4) break;
  }
  return parts.join(" ");
}

/** Find the incidents in one session. */
export function mineSession(lines: LogLine[], session: string, opts: { slowMs?: number; loopN?: number; loopWindowMs?: number } = {}): Incident[] {
  const slowMs = opts.slowMs ?? 10_000;
  const loopN = opts.loopN ?? 40;
  const loopWin = opts.loopWindowMs ?? 60_000;
  const out: Incident[] = [];
  let heard: string | undefined;
  let said: string | undefined;
  let heardAt: number | null = null;
  let heardAtT = "";
  const recent = new Map<string, number[]>();
  const looped = new Set<string>();

  const add = (l: LogLine, kind: string, severity: Severity, detail: string) =>
    out.push({ session, at: l.t ?? "", kind, severity, event: `${l.src}:${l.ev}`, detail, heard, said });

  for (const l of lines) {
    const key = `${l.src}:${l.ev}`;
    const ms = typeof l.ms === "number" ? l.ms : null;

    // Loops: the same event far too many times in a short window.
    if (ms != null && !looped.has(key) && !/^(ipc:tts|voice:play|app:say|app:say_done|ears:)/.test(key)) {
      const arr = recent.get(key) ?? [];
      arr.push(ms);
      while (arr.length && ms - arr[0] > loopWin) arr.shift();
      recent.set(key, arr);
      if (arr.length >= loopN) {
        looped.add(key);
        add(l, "loop", "high", `${arr.length}x in ${Math.round(loopWin / 1000)}s`);
      }
    }

    if (key === "app:heard") {
      // Background talk Milo is meant to ignore doesn't count as a request.
      const toMilo = ["direct", "addressed", "pushToTalk", "forced", "followWindow"].some((f) => l[f] === true || l[f] === "true");
      const flagged = ["direct", "addressed", "pushToTalk", "forced", "followWindow"].some((f) => f in l);
      if (flagged && !toMilo) continue;
      // just "Hey Milo": he chimes and waits for the command, so there's no reply to time (Nov 30 false alarm)
      if (/^\W*(?:(?:hey|hi|hello|okay|ok|yo)\W+)?(?:milo|mylo)\W*$/i.test(str(l.text, 200))) continue;
      heard = str(l.text, 200);
      heardAt = ms;
      heardAtT = l.t ?? "";
      continue;
    }
    if (key === "app:say") {
      said = str(l.text, 200);
      if (heardAt != null && ms != null && ms - heardAt > slowMs) {
        out.push({ session, at: heardAtT, kind: "slow", severity: ms - heardAt > slowMs * 2 ? "high" : "medium", event: "app:heard→say", detail: `${((ms - heardAt) / 1000).toFixed(1)}s to first reply`, heard, said });
      }
      heardAt = null;
      continue;
    }
    if (key === "app:frustration") {
      add(l, "frustration", "high", `repeated after ${str(l.secondsLater)}s: "${str(l.was, 100)}" → "${str(l.now, 100)}"`);
      continue;
    }
    if (key === "app:route_ai" && String(l.failed) === "true") {
      add(l, "router_failed", "high", detailOf(l));
      continue;
    }
    if (key === "app:sweep_done") {
      const n = Number(l.n ?? 0);
      const missed = Array.isArray(l.missed) ? l.missed.length : 0;
      if (n > 0 && missed >= n) add(l, "missed_all", "high", `filled 0 of ${n}`);
      continue;
    }
    if (key === "job:needs_you") {
      add(l, "needs_you", "medium", str(l.question, 160));
      continue;
    }
    if (key === "ipc:task" && l.out && typeof l.out === "object" && (l.out as { ok?: unknown }).ok === false) {
      add(l, "task_failed", "medium", str((l.out as { text?: unknown }).text, 160));
      continue;
    }
    if (BENIGN.test(key)) continue;
    if (ERRORISH.test(l.ev)) add(l, "error", HIGH_ERRORS.has(key) ? "high" : "medium", detailOf(l));
  }
  return out;
}

/** Turn a detail into a stable fingerprint so the same bug from different sessions groups together. */
export function fingerprint(i: Incident): string {
  const d = i.detail
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/https?:\/\/\S+/g, "URL")
    .slice(0, 70);
  return `${i.kind}|${i.event}|${i.kind === "slow" || i.kind === "frustration" ? "" : d}`;
}

const RANK: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/** Group incidents across sessions, most important first. */
export function summarize(incidents: Incident[], maxExamples = 3): Signature[] {
  const by = new Map<string, Signature>();
  for (const i of incidents) {
    const key = fingerprint(i);
    let s = by.get(key);
    if (!s) {
      s = { key, kind: i.kind, severity: i.severity, event: i.event, detail: i.detail, count: 0, sessions: [], examples: [] };
      by.set(key, s);
    }
    s.count++;
    if (RANK[i.severity] > RANK[s.severity]) s.severity = i.severity;
    if (!s.sessions.includes(i.session)) s.sessions.push(i.session);
    if (s.examples.length < maxExamples) s.examples.push(i);
  }
  return [...by.values()].sort((a, b) => RANK[b.severity] - RANK[a.severity] || b.sessions.length - a.sessions.length || b.count - a.count);
}

/** Things the student said right before a failure: candidates for new router/regression cases. */
export function caseCandidates(incidents: Incident[]): { say: string; kind: string; detail: string; session: string }[] {
  const seen = new Set<string>();
  const out: { say: string; kind: string; detail: string; session: string }[] = [];
  for (const i of incidents) {
    if (!i.heard || i.kind === "slow" || i.kind === "loop") continue;
    const k = i.heard.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ say: i.heard, kind: i.kind, detail: i.detail, session: i.session });
  }
  return out;
}

/** A short report a person can read in a minute. */
export function report(sigs: Signature[], sessions: number): string {
  const lines = [`# Milo log report`, ``, `${sessions} sessions, ${sigs.reduce((n, s) => n + s.count, 0)} incidents, ${sigs.length} distinct problems.`, ``];
  for (const sev of ["high", "medium", "low"] as Severity[]) {
    const group = sigs.filter((s) => s.severity === sev);
    if (!group.length) continue;
    lines.push(`## ${sev[0].toUpperCase() + sev.slice(1)} (${group.length})`, ``);
    for (const s of group) {
      const ex = s.examples[0];
      lines.push(`- **${s.kind}** \`${s.event}\` ×${s.count} in ${s.sessions.length} session(s): ${s.detail}`);
      if (ex?.heard) lines.push(`  - student said: "${ex.heard}"`);
    }
    lines.push(``);
  }
  return lines.join("\n");
}
