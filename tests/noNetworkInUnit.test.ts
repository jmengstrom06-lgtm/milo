// W5 round 3 (PR #179 review, BLOCKER): the fake-student harness's unit tests must make ZERO network calls.
// On 34db47b tests/headlessLesson.test.ts stubbed teachFromScreen / askMilo / doPartFromText but not the calculator
// check's own AI call (src/main/mathcheck.ts checkMath -> callTool "compute"), so its lesson and do-part flows went
// through the real gateway: a guest sign-up POST to Supabase on every call, and, with ANTHROPIC_API_KEY set (the
// nightly unit suite sets it, with no cost cap), about 9 real paid POSTs to api.anthropic.com per run, with results
// that depended on the real calculator.
//
// How this proves it: every harness test file (tests/harness*.test.ts and tests/headless*.test.ts, so a new one is
// covered the day it is added) is run in a child vitest with ANTHROPIC_API_KEY set to a dummy key and the network
// blocked (tests/stubs/noNetwork.ts: global fetch, node:http and node:https record the call and throw). Any call is
// a failure here, named with its test. Whether those tests pass is their own business (harnessFidelity2 fails on
// purpose until the builder's fix); this file only checks that they ran and never reached the network.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { anthropic } from "../src/main/gateway";
// (the same blocker, in this file too: for the check that it catches the gateway)
import { takeBlocked } from "./stubs/noNetwork";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TESTS = path.join(ROOT, "tests");
const FILES = fs
  .readdirSync(TESTS)
  .filter((f) => /^(harness|headless)\w*\.test\.ts$/.test(f))
  .sort();
const DUMMY_KEY = "sk-ant-dummy-no-network-in-unit-tests";

type Assertion = { title: string; fullName?: string; status: string };
type FileResult = { name: string; assertionResults: Assertion[] };
type Report = { testResults: FileResult[] };

function runHarnessTests() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-nonet-"));
  const log = path.join(dir, "calls.jsonl");
  const report = path.join(dir, "report.json");
  fs.writeFileSync(log, "");
  // a clean child: no vitest state from this run, a dummy key, the network log
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(VITEST|TINYPOOL|NODE_OPTIONS$)/.test(k)) env[k] = v;
  Object.assign(env, { ANTHROPIC_API_KEY: DUMMY_KEY, MILO_NET_LOG: log, CI: "1" });
  const r = spawnSync(
    process.execPath,
    [path.join(ROOT, "node_modules", "vitest", "vitest.mjs"), "run", ...FILES.map((f) => `tests/${f}`), "-c", "tests/stubs/vitest.noNetwork.config.ts", "--reporter=json", `--outputFile=${report}`],
    { cwd: ROOT, env, encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 }
  );
  const calls = fs
    .readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { file: string; test: string; how: string; to: string });
  const json = fs.existsSync(report) ? (JSON.parse(fs.readFileSync(report, "utf8")) as Report) : null;
  fs.rmSync(dir, { recursive: true, force: true });
  return { calls, json, out: `${r.stdout ?? ""}\n${r.stderr ?? ""}`.slice(-4000), error: r.error };
}

describe("W5 round 3: the fake-student harness's unit tests make zero network calls (dummy ANTHROPIC_API_KEY)", () => {
  it("the blocker catches the gateway's own road out, with a dummy key (so the guard below is not vacuous)", async () => {
    const was = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = DUMMY_KEY;
    try {
      await anthropic({ max_tokens: 5, messages: [{ role: "user", content: "hi" }] }).catch(() => null);
    } finally {
      if (was === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = was;
    }
    // each blocked entry is "<how> <url>" (e.g. "fetch https://api.anthropic.com/v1/messages"): parse the url, match its host exactly
    const blocked = takeBlocked();
    const hostOf = (entry: string) => {
      try {
        return new URL(entry.slice(entry.indexOf(" ") + 1)).host;
      } catch {
        return "";
      }
    };
    expect(blocked.map(hostOf), `the gateway's call to api.anthropic.com was not caught by the blocker: ${JSON.stringify(blocked)}`).toContain("api.anthropic.com");
  });

  it("every harness test file runs (lesson, do part, explain again, question, Kit Study, teach-or-do, calculator check) and none reaches the network", () => {
    expect(FILES).toEqual(expect.arrayContaining(["headlessLesson.test.ts", "harnessFidelity.test.ts", "harnessFidelity2.test.ts"]));
    const { calls, json, out, error } = runHarnessTests();
    expect(error, out).toBeUndefined();
    expect(json, `the child run wrote no report:\n${out}`).toBeTruthy();
    // every file ran, with its tests (a file that failed to load would make this guard vacuous)
    for (const f of FILES) {
      const res = json!.testResults.find((t) => t.name.endsWith(`/tests/${f}`));
      expect(res, `${f} did not run:\n${out}`).toBeTruthy();
      expect(res!.assertionResults.length, `${f} ran no tests:\n${out}`).toBeGreaterThan(0);
    }
    // the flows the review named are among what ran (so they are what this guard covers)
    const titles = json!.testResults.flatMap((t) => t.assertionResults.map((a) => `${path.basename(t.name)} ${a.fullName ?? a.title}`)).join("\n");
    for (const flow of [/headlessLesson.*'teach me problem 3'/, /headlessLesson.*do part b/i, /headlessLesson.*explain that again/, /headlessLesson.*lesson\/question/, /headlessLesson.*z-scores/, /harnessFidelity.*teach it, or do it/i, /harnessFidelity.*calculator/i])
      expect(titles, `no harness test covers ${flow}`).toMatch(flow);
    const named = calls.map((c) => `${path.basename(c.file)} > ${c.test}: ${c.how} ${c.to}`);
    expect(named, "a harness unit test reached the network (stub the AI call it makes, as tests/harnessFidelity.test.ts does)").toEqual([]);
  }, 300_000);
});
