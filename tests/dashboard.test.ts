// The scores dashboard (tools/dashboard.cjs): scorecard history -> one static page for Jake.
// The repo is public, so the page must hold numbers only: no links, no scripts, no log text.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
type Change = { kind: string; text: string };
type Area = { id: string; name: string; state: string; pass: number | null; total: number | null; rate: number | null; change: Change; trend: { rate: number | null }[]; failingSince: { day: string; nights: number; atLeast: boolean } | null };
type View = { status: string; title: string; detail: string; stale: boolean; areas: Area[]; failing: { name: string; state: string }[]; overall: { ok: number; total: number }[]; cost: { lastNight: number | null; monthToDate: number; nights: unknown[] } };
const d = require("../tools/dashboard.cjs") as {
  AREAS: [string, string, string][];
  parseHistory: (text: string) => unknown[];
  view: (h: unknown[], opts?: { now?: number; expected?: string[]; incomplete?: boolean }) => View;
  dashboard: (text: string, opts?: { now?: number; expected?: string[]; incomplete?: boolean }) => string;
};

type S = { suite: string; ok: boolean; pass?: number; total?: number; seconds?: number; cost_usd?: number | null; stream_usd?: number; mode?: string; [k: string]: unknown };
const s = (suite: string, ok: boolean, pass?: number, total?: number, cost = 0.1): S => ({ suite, ok, ...(pass !== undefined ? { pass, total } : {}), seconds: 120, cost_usd: cost, mode: "full" });
const night = (date: string, suites: S[], extra: Record<string, unknown> = {}) => JSON.stringify({ date, sha: "70422258ef318a1e6ddce512d691cd33987d3af2", run: "1", suites_passed: suites.filter((x) => x.ok).length, suites_total: suites.length, cost_usd: suites.reduce((n, x) => n + (x.cost_usd || 0), 0), suites, ...extra });
const jsonl = (...lines: string[]) => lines.join("\n") + "\n";
const NOW = Date.parse("2026-12-02T15:00:00Z");
const v = (text: string, opts: { now?: number; expected?: string[]; incomplete?: boolean } = {}) => d.view(d.parseHistory(text), { now: NOW, ...opts });
const area = (vw: View, id: string) => vw.areas.find((a) => a.id === id)!;

describe("dashboard: reading the history", () => {
  it("skips bad lines and keeps nights in date order", () => {
    const text = ["not json", night("2026-12-02T08:30:00Z", [s("router", true, 124, 124)]), '{"no":"suites"}', night("2026-12-01T08:30:00Z", [s("router", false, 100, 124)]), JSON.stringify({ date: "garbage", suites: [] })].join("\n");
    const h = d.parseHistory(text);
    expect(h).toHaveLength(2);
    const vw = d.view(h, { now: NOW });
    expect(area(vw, "router").change.text).toBe("Fixed");
  });
});

describe("dashboard: the view", () => {
  it("all green: a green headline, pass rates and the change vs the night before", () => {
    const vw = v(jsonl(night("2026-12-01T08:30:00Z", [s("router", true, 120, 124), s("classes", true, 40, 40)]), night("2026-12-02T08:30:00Z", [s("router", true, 124, 124), s("classes", true, 39, 40)])));
    expect(vw.status).toBe("pass");
    expect(vw.title).toBe("All passed");
    expect(area(vw, "router")).toMatchObject({ name: "Understanding requests", state: "pass", pass: 124, total: 124, rate: 1 });
    expect(area(vw, "router").change).toEqual({ kind: "good", text: "Up 3.2 pts" });
    expect(area(vw, "classes").name).toBe("Class questions");
    expect(area(vw, "classes").change).toEqual({ kind: "bad", text: "Down 2.5 pts" });
    expect(vw.failing).toEqual([]);
  });

  it("first night: no comparison, nothing breaks", () => {
    const vw = v(jsonl(night("2026-12-02T08:30:00Z", [s("router", true, 124, 124), s("student", false, 4, 12)])));
    expect(vw.status).toBe("fail");
    expect(vw.title).toBe("1 area failing");
    expect(area(vw, "router").change.text).toBe("New");
    expect(area(vw, "student").failingSince).toMatchObject({ nights: 1, atLeast: false });
    expect(area(vw, "student").trend).toHaveLength(1);
    expect(d.dashboard(jsonl(night("2026-12-02T08:30:00Z", [s("router", true, 124, 124)])), { now: NOW })).toContain("All passed");
  });

  it("a missing suite is a failure ('No result'), never silence", () => {
    const text = jsonl(night("2026-12-01T08:30:00Z", [s("router", true, 124, 124), s("mac-smoke", true, 11, 11)]), night("2026-12-02T08:30:00Z", [s("router", true, 124, 124)]));
    // gone since the night before (no expected list given)
    const a = v(text);
    expect(area(a, "mac-smoke")).toMatchObject({ state: "missing", change: { kind: "bad", text: "No result" } });
    expect(a.status).toBe("fail");
    expect(a.failing).toEqual([expect.objectContaining({ name: "Mac app smoke test", state: "missing" })]);
    // expected but never seen at all
    const b = v(text, { expected: ["router", "mac-smoke", "guide"] });
    expect(area(b, "guide").state).toBe("missing");
    expect(b.title).toBe("2 areas failing");
  });

  it("a partial night: suites without a score still show passed/failed, and missing ones fail", () => {
    const text = jsonl(night("2026-12-02T08:30:00Z", [s("unit", true), s("mac-build", false), s("router", true, 124, 124)]));
    const vw = v(text, { expected: ["unit", "mac-build", "router", "doc"] });
    expect(area(vw, "unit")).toMatchObject({ state: "pass", pass: null, rate: null });
    expect(area(vw, "unit").trend[0].rate).toBe(1);
    expect(area(vw, "mac-build").trend[0].rate).toBe(0);
    expect(area(vw, "doc").state).toBe("missing");
    expect(vw.failing.map((f) => f.name)).toEqual(["Google Docs changes", "Mac app builds"]);
    const html = d.dashboard(text, { now: NOW, expected: ["unit", "mac-build", "router", "doc"] });
    expect(html).toContain("No result");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("null");
  });

  it("NO RESULTS: no history, a night with no suites, or a night that didn't finish", () => {
    const none = v("");
    expect(none).toMatchObject({ status: "none", title: "NO RESULTS" });
    expect(none.areas).toEqual([]);
    expect(d.dashboard("", { now: NOW })).toContain("NO RESULTS");

    const empty = v(jsonl(night("2026-12-01T08:30:00Z", [s("router", true, 124, 124)]), night("2026-12-02T08:30:00Z", [])));
    expect(empty).toMatchObject({ status: "fail", title: "NO RESULTS" });

    // the last complete night was all green, but tonight saved nothing: never show the old green
    const green = jsonl(night("2026-12-02T08:30:00Z", [s("router", true, 124, 124)]));
    const inc = v(green, { incomplete: true });
    expect(inc.status).toBe("fail");
    expect(inc.title).toBe("Last night did not finish");
    const html = d.dashboard(green, { now: NOW, incomplete: true });
    expect(html).toContain("Last night did not finish");
    expect(html).not.toContain("All passed");
  });

  it("an old last night says so (the dashboard stopped updating)", () => {
    const vw = v(jsonl(night("2026-11-28T08:30:00Z", [s("router", true, 124, 124)])));
    expect(vw.stale).toBe(true);
    expect(vw.detail).toMatch(/4 days ago/);
    expect(v(jsonl(night("2026-12-02T08:30:00Z", [s("router", true, 124, 124)]))).stale).toBe(false);
  });

  it("failing since: the first night of the current failing streak", () => {
    const text = jsonl(
      night("2026-11-27T14:30:00Z", [s("student", false, 2, 12), s("router", true, 1, 1)]),
      night("2026-11-28T14:30:00Z", [s("student", true, 12, 12), s("router", true, 1, 1)]),
      night("2026-11-29T14:30:00Z", [s("student", false, 4, 12), s("router", true, 1, 1)]),
      night("2026-11-30T14:30:00Z", [s("router", true, 1, 1)]), // student missing: still not passing
      night("2026-12-01T14:30:00Z", [s("student", false, 5, 12), s("router", true, 1, 1)]),
    );
    const st = area(v(text), "student");
    expect(st.failingSince).toEqual({ day: "Sun, Nov 29", nights: 3, atLeast: false });
    expect(area(v(text), "router").failingSince).toBeNull();
    // failing on every night on record: "since at least"
    const always = v(jsonl(night("2026-11-30T14:30:00Z", [s("student", false, 4, 12)]), night("2026-12-01T14:30:00Z", [s("student", false, 4, 12)])));
    expect(area(always, "student").failingSince).toMatchObject({ nights: 2, atLeast: true });
    expect(d.dashboard(jsonl(night("2026-11-30T14:30:00Z", [s("student", false, 4, 12)]), night("2026-12-01T14:30:00Z", [s("student", false, 4, 12)])), { now: NOW })).toContain("failing since at least Mon, Nov 30 (2 nights in a row)");
    // a brand-new suite that fails isn't "failing since" before it existed
    const fresh = v(jsonl(night("2026-11-30T14:30:00Z", [s("router", true, 1, 1)]), night("2026-12-01T14:30:00Z", [s("router", true, 1, 1), s("guide", false, 1, 11)])));
    expect(area(fresh, "guide").failingSince).toMatchObject({ nights: 1, atLeast: false });
  });

  it("cost: last night, month to date (Central time), streamed calls included", () => {
    const text = jsonl(
      night("2026-11-30T14:00:00Z", [s("router", true, 1, 1, 5)]),
      night("2026-12-01T05:00:00Z", [s("router", true, 1, 1, 7)]), // Nov 30, 11pm Central: still November
      night("2026-12-01T14:00:00Z", [s("router", true, 1, 1, 2)]),
      night("2026-12-02T14:00:00Z", [{ ...s("router", true, 1, 1, 1), stream_usd: 0.5 }, { ...s("mac-smoke", true, 11, 11), cost_usd: null }]),
    );
    const vw = v(text, { now: Date.parse("2026-12-02T20:00:00Z") });
    expect(vw.cost.lastNight).toBeCloseTo(1.5, 6);
    expect(vw.cost.monthToDate).toBeCloseTo(3.5, 6);
    expect(vw.cost.nights).toHaveLength(4);
  });

  it("every nightly suite has a plain-English name", () => {
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const expected = yml.match(/NIGHTLY_EXPECTED:\s*(\S+)/)![1].split(",");
    const names = new Map(d.AREAS.map(([id, name]) => [id, name]));
    for (const id of expected) {
      expect(names.get(id), id).toBeTruthy();
      expect(names.get(id)).not.toBe(id);
    }
  });
});

describe("dashboard: the page is safe to keep in a public repo", () => {
  const leaky = jsonl(
    night("2026-12-01T08:30:00Z", [{ ...s("router", true, 124, 124), score: "Router: 124/124 LOGLINE-SCORE", tail: "LOGLINE-TAIL student Jane Doe jane@tcu.edu", fails: ["FAIL LOGLINE-FAIL https://evil.example/x"] }]),
    night(
      "2026-12-02T08:30:00Z",
      [
        { ...s("router", false, 100, 124), tail: "LOGLINE-TAIL2", why: "LOGLINE-WHY", hash: "d899e24fc96af459" },
        { ...s("<img src=x onerror=alert(1)>", false, 1, 2) },
        { ...s("student", false, 4, 12), notes: "<script>alert(1)</script>" },
      ],
      { sha: "<script>https://x.example</script>", note: "LOGLINE-TOP http://leak.example", run: "LOGLINE-RUN" },
    ),
  );
  const html = d.dashboard(leaky, { now: NOW, expected: ["router", "student", "mac-smoke"] });

  it("no external URLs, scripts, fonts or images", () => {
    expect(html).not.toMatch(/https?:/i);
    expect(html).not.toMatch(/\/\/[a-z0-9]/i);
    expect(html).not.toMatch(/<script|<link|<img|<iframe|<object|<embed|@import|url\(|@font-face|\bsrc=|\bhref=/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it("no log text or anything outside the whitelisted numbers", () => {
    expect(html).not.toContain("LOGLINE");
    expect(html).not.toContain("Jane");
    expect(html).not.toContain("tcu.edu");
    expect(html).not.toContain("alert");
    expect(html).not.toContain("d899e24fc96af459");
    // the real content is still there
    expect(html).toContain("Understanding requests");
    expect(html).toContain("100 of 124");
    expect(html).toContain("Fake student");
  });

  it("is one self-contained page with light and dark", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain("<svg");
  });
});

describe("dashboard: command line and the nightly", () => {
  it("writes the page from a scorecard file, and from a missing one (NO RESULTS)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash-"));
    const src = path.join(dir, "scorecard.jsonl");
    fs.writeFileSync(src, jsonl(night("2026-12-02T08:30:00Z", [s("router", false, 100, 124)])));
    const tool = path.join(__dirname, "../tools/dashboard.cjs");
    execFileSync("node", [tool, src, path.join(dir, "a.html")], { env: { ...process.env, NIGHTLY_EXPECTED: "router,guide" } });
    const a = fs.readFileSync(path.join(dir, "a.html"), "utf8");
    expect(a).toContain("2 areas failing");
    execFileSync("node", [tool, path.join(dir, "nope.jsonl"), path.join(dir, "b.html"), "--incomplete"], { env: { ...process.env, NIGHTLY_EXPECTED: "" } });
    expect(fs.readFileSync(path.join(dir, "b.html"), "utf8")).toContain("NO RESULTS");
  });

  it("nightly.yml builds it right after the scorecard is saved, on the data branch only, never failing the report", () => {
    const yml = fs.readFileSync(path.join(__dirname, "../.github/workflows/nightly.yml"), "utf8");
    const save = yml.indexOf("- name: Save tonight's scorecard (main only)");
    const dash = yml.indexOf("- name: Update the scores dashboard (main only)");
    expect(save).toBeGreaterThan(0);
    expect(dash).toBeGreaterThan(save);
    const step = yml.slice(dash);
    expect(step).toContain("if: github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')");
    expect(step).toContain("continue-on-error: true");
    expect(step).toContain('git show "$GITHUB_SHA:tools/dashboard.cjs"');
    expect(step).toContain("scorecard.jsonl dashboard.html --incomplete");
    expect(step).toContain("git push -q origin dash:reliability-data");
    // one definition, shared by the report and the dashboard
    expect(yml.match(/NIGHTLY_EXPECTED:/g)).toHaveLength(1);
    // never published anywhere public beyond the branch
    expect(yml).not.toMatch(/pages|deploy-pages|upload-pages-artifact/i);
  });
});

describe("dashboard: off nights are not passes (Dec 5)", () => {
  const off = (suite: string): S => ({ suite, ok: true, seconds: 0, cost_usd: 0, mode: "off" });
  const D1 = "2026-11-30T08:30:00Z", D2 = "2026-12-01T08:30:00Z", D3 = "2026-12-02T08:30:00Z";

  it("a failure followed by an off night stays failing: never 'Fixed', never 'All passed'", () => {
    const vw = v(jsonl(night(D1, [s("classes", true, 40, 40), s("unit", true)]), night(D2, [s("classes", false, 30, 40), s("unit", true)]), night(D3, [off("classes"), s("unit", true)])));
    const c = area(vw, "classes");
    expect(c.state).toBe("fail");
    expect(c.change.text).not.toBe("Fixed");
    expect(c.failingSince).toMatchObject({ nights: 1 });
    expect(vw.status).toBe("fail");
    expect(vw.title).not.toBe("All passed");
    expect(vw.failing.map((f) => f.name)).toContain(c.name);
    expect(vw.detail).toContain("still failing from their last run");
  });

  it("an off night after a pass is shown as not run, not as a pass", () => {
    const vw = v(jsonl(night(D2, [s("classes", true, 40, 40), s("unit", true)]), night(D3, [off("classes"), s("unit", true)])));
    const c = area(vw, "classes");
    expect(c.state).toBe("off");
    expect(c.change.kind).toBe("none");
    expect(c.change.text).toBe("Not run (off night)");
    expect(vw.status).toBe("pass");
    expect(vw.title).not.toBe("All passed");
    expect(vw.detail).toContain("not run");
    // the trend has a gap on the off night, not a 100% point
    expect(c.trend[c.trend.length - 1].rate).toBeNull();
    // the per-night bar counts only areas that ran
    expect(vw.overall[vw.overall.length - 1]).toMatchObject({ ok: 1, total: 1 });
    const html = d.dashboard(jsonl(night(D2, [s("classes", true, 40, 40), s("unit", true)]), night(D3, [off("classes"), s("unit", true)])), { now: NOW });
    expect(html).toContain("Not run");
  });

  it("after an off night, a run is compared with the last night it really ran", () => {
    const vw = v(jsonl(night(D1, [s("classes", true, 40, 40)]), night(D2, [off("classes")]), night(D3, [s("classes", false, 30, 40)])));
    expect(area(vw, "classes").change.text).toBe("Broke");
    const vw2 = v(jsonl(night(D1, [s("classes", false, 30, 40)]), night(D2, [off("classes")]), night(D3, [s("classes", false, 30, 40)])));
    // failing on both real runs: the streak counts the real runs, the off night neither breaks nor adds to it
    expect(area(vw2, "classes").failingSince).toMatchObject({ nights: 2 });
  });

  it("off last night and never run before, then runs: 'New', not 'Same'", () => {
    const vw = v(jsonl(night(D2, [off("classes"), s("unit", true)]), night(D3, [s("classes", true, 40, 40), s("unit", true)])));
    expect(area(vw, "classes").change.text).toBe("New");
  });

  it("a night where everything was off never reads green", () => {
    const vw = v(jsonl(night(D3, [off("classes"), off("router")])));
    expect(vw.status).not.toBe("pass");
    expect(vw.title).toBe("Nothing ran (all off)");
  });

  it("a failing streak that reaches back to the start of the history says 'at least', even past an off night", () => {
    const vw = v(jsonl(night(D1, [off("classes")]), night(D2, [s("classes", false, 30, 40)]), night(D3, [s("classes", false, 30, 40)])));
    expect(area(vw, "classes").failingSince).toMatchObject({ nights: 2, atLeast: true });
  });

  it("an off row that says it failed is still a failure", () => {
    const vw = v(jsonl(night(D3, [{ suite: "classes", ok: false, seconds: 0, cost_usd: 0, mode: "off" }])));
    expect(area(vw, "classes").state).toBe("fail");
  });
});
