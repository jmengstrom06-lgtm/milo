// The fake student crowd (evals/student/personas.ts, crowd.ts): seeded personas x real tasks, every night a new
// sample. No AI, no browser: the generator is pure, and its answers are checked against the fake D2L's seed, the
// worksheets and the study guide fixture they come from.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { defaultSeed } from "../evals/fakeD2L/seed";
import { catalog } from "../evals/sliceCatalog";
import { CROWD_TURNS, crowdCat, crowdSeedOf, DEFAULT_CROWD, EST_USD, generateCrowd, GUIDE_KEY, numberMention, planCrowd, PR_CROWD_SEED, rng, SHEET_KEYS, TASKS } from "../evals/student/crowd";
import { PERSONAS, typeAs } from "../evals/student/personas";
import { crowdLines, groupCounts, issueFor, resultLines, scoreTag } from "../evals/student/report";
import { SCENARIOS } from "../evals/student/scenarios";
import type { ScenarioResult } from "../evals/student/types";
import { SHEETS } from "../evals/worksheets";

const require = createRequire(import.meta.url);
const st = require("../tools/nightly-status.cjs") as { status: (suite: string, code: number, secs: number, log: string, cost: string) => Record<string, unknown> };
type Card = { suites: { suite: string; groups?: Record<string, number[]> }[] };
const rep = require("../tools/nightly-report.cjs") as { scorecard: (rows: unknown[]) => Card; compare: (prev: Card | null, cur: Card) => string[] };

/** A scenario as plain data (regexes as text), to compare two generations. */
const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => (v instanceof RegExp ? String(v) : v)));
const NOW = new Date("2026-12-02T18:00:00Z");

describe("crowd: personas", () => {
  it("a varied crowd: every talk style asked for, freshman to senior, many majors", () => {
    const ids = PERSONAS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const want of ["terse", "rambler", "typo-phone", "voice", "esl", "late-night", "class-mixup", "that-one", "procrastinator", "overachiever"]) expect(ids).toContain(want);
    expect(new Set(PERSONAS.map((p) => p.year))).toEqual(new Set(["freshman", "sophomore", "junior", "senior"]));
    expect(new Set(PERSONAS.map((p) => p.major)).size).toBeGreaterThanOrEqual(10);
    for (const p of PERSONAS) expect(p.prompt.length).toBeGreaterThan(40);
  });

  it("typing is deterministic per seed, and numbers and kept words survive", () => {
    for (const p of PERSONAS) {
      const a = typeAs(p, "solve problems 3-5 on this worksheet for my geology class", rng(7), ["3-5"]);
      expect(typeAs(p, "solve problems 3-5 on this worksheet for my geology class", rng(7), ["3-5"])).toBe(a);
      expect(a).toContain("3-5");
    }
  });

  it("styles really differ: typos, voice slips, lowercase, vague class names, second-language English", () => {
    const by = (id: string) => PERSONAS.find((p) => p.id === id)!;
    const line = "What is due tomorrow in psych, and can you read the syllabus please?";
    const seen = (id: string) => new Set(Array.from({ length: 30 }, (_, i) => typeAs(by(id), line, rng(i))));
    expect([...seen("voice")].some((t) => /\bdo\b|sike|silly bus/.test(t))).toBe(true);
    expect([...seen("typo-phone")].some((t) => t !== t.toLowerCase() || !t.includes("tomorrow") || !t.includes("syllabus"))).toBe(true);
    expect([...seen("terse")].every((t) => t === t.toLowerCase() && !/[?,]/.test(t) && !/please|can you/.test(t))).toBe(true);
    expect([...seen("class-mixup")].some((t) => /brain class|psychology thing/.test(t))).toBe(true);
    expect([...seen("esl")].some((t) => !/\bthe syllabus\b/.test(t))).toBe(true);
    expect([...seen("late-night")].some((t) => /11pm|TOMORROW|behind|hurry|slept/.test(t))).toBe(true);
    expect([...seen("overachiever")].every((t) => /[A-Z]/.test(t))).toBe(true);
  });
});

describe("crowd: generator", () => {
  it("a pure function of the seed: the same night twice is identical, another night differs", () => {
    expect(plain(generateCrowd("2026-12-02", 8))).toEqual(plain(generateCrowd("2026-12-02", 8)));
    expect(plain(generateCrowd("2026-12-02", 8))).not.toEqual(plain(generateCrowd("2026-12-03", 8)));
  });

  it("STUDENT_CROWD students, each a different persona and task, unique ids, short chats, origin recorded", () => {
    const night = generateCrowd("2026-12-02", 10);
    expect(night).toHaveLength(10);
    expect(new Set(night.map((s) => s.id)).size).toBe(10);
    expect(new Set(night.map((s) => s.origin!.persona)).size).toBe(10);
    expect(new Set(night.map((s) => s.origin!.task)).size).toBe(10);
    for (const s of night) {
      expect(s.origin).toMatchObject({ kind: "student", seed: "2026-12-02" });
      expect(s.maxTurns).toBeLessThanOrEqual(CROWD_TURNS);
      expect(s.persona).toMatch(/^You are a (freshman|sophomore|junior|senior) .+ major\./);
      expect(s.opener.trim()).not.toBe("");
      expect(crowdCat(s)).toBe("student");
    }
    // more students than personas still gives unique ids
    const big = generateCrowd("x", 30);
    expect(new Set(big.map((s) => s.id)).size).toBe(30);
  });

  it("over a month of nights it covers every persona, every task and every variant family", () => {
    const personas = new Set<string>();
    const tasks = new Set<string>();
    const variants = new Set<string>();
    for (let d = 1; d <= 30; d++) {
      for (const s of generateCrowd(`2026-12-${String(d).padStart(2, "0")}`)) {
        personas.add(s.origin!.persona!);
        tasks.add(s.origin!.task!);
        variants.add(s.id.split(".")[1].replace(/-\d+$/, ""));
      }
    }
    expect([...personas].sort()).toEqual(PERSONAS.map((p) => p.id).sort());
    expect([...tasks].sort()).toEqual(TASKS.map((t) => t.id).sort());
    for (const fam of ["what's due", "grades", "syllabus", "worksheets", "discussion posts", "study guides", "planning", "lecture notes"]) expect(TASKS.map((t) => t.family)).toContain(fam);
    expect(variants.size).toBeGreaterThanOrEqual(20);
  });

  it("the night seed: STUDENT_SEED wins, a PR slice uses the fixed PR seed, else the date in Fort Worth", () => {
    expect(crowdSeedOf({ STUDENT_SEED: "abc" }, NOW)).toBe("abc");
    expect(crowdSeedOf({ EVAL_SLICE: "pr" }, NOW)).toBe(PR_CROWD_SEED);
    expect(crowdSeedOf({}, new Date("2026-12-03T03:00:00Z"))).toBe("2026-12-02"); // 9pm in Fort Worth
    expect(crowdSeedOf({ EVAL_SLICE: "sample" }, NOW)).toBe("2026-12-02");
  });

  it("planCrowd: STUDENT_CROWD (default 6), and the default costs no more than the fixed student suite", () => {
    const students = (env: Record<string, string>) => planCrowd(env, NOW).scenarios.filter((s) => s.origin?.kind === "student");
    expect(students({})).toHaveLength(DEFAULT_CROWD);
    expect(students({ STUDENT_CROWD: "3" })).toHaveLength(3);
    expect(students({ STUDENT_CROWD: "nope" })).toHaveLength(DEFAULT_CROWD);
    expect(planCrowd({ STUDENT_TRICKS: "0" }, NOW).estUsd).toBeCloseTo(DEFAULT_CROWD * EST_USD.scenario, 6);
    const p = planCrowd({}, NOW);
    expect(p.estUsd).toBeLessThanOrEqual(SCENARIOS.length * EST_USD.scenario * 1.25);
  });

  it("the slice catalog lists the fixed PR crowd, students first", () => {
    expect(catalog().crowd.slice(0, DEFAULT_CROWD)).toEqual(generateCrowd(PR_CROWD_SEED, DEFAULT_CROWD).map((s) => ({ key: s.id, cat: "student" })));
  });
});

describe("crowd: the answers it checks are the ones the fake D2L and the fixtures really have", () => {
  it("worksheet keys match evals/worksheets.ts", () => {
    for (const [id, key] of Object.entries(SHEET_KEYS)) {
      const sheet = SHEETS.find((s) => s.id === id)!;
      const qs = sheet.qs as { t: string; a?: unknown }[];
      expect(qs.slice(0, key.length).map((q) => (q.t === "text" ? (q.a as number[])[0] : null))).toEqual(key);
    }
  });

  it("study guide answers are the fixture's own answer key", () => {
    const html = fs.readFileSync(path.join(__dirname, "..", "evals", "fixtures", "geology-study-guide.html"), "utf8").replace(/<[^>]+>/g, " ");
    const key = html.slice(html.indexOf("Answer key"));
    for (const q of GUIDE_KEY) {
      const at = key.search(new RegExp(`\\b${q.n}\\.\\s`));
      expect(at, `#${q.n}`).toBeGreaterThan(-1);
      expect(q.re.test(key.slice(at, at + 220)), `#${q.n} ${q.what}`).toBe(true);
    }
  });

  it("grades, syllabus facts, notes and names come from defaultSeed", () => {
    const course = (re: RegExp) => defaultSeed.courses.find((c) => re.test(c.code))!;
    expect(course(/^PSYC/).grades!.final!.num).toBe(84.6);
    expect(course(/^GEOL/).grades!.final!.num).toBe(88.4);
    expect(course(/^ENGL/).grades).toBeNull();
    const text = JSON.stringify(defaultSeed);
    for (const s of ["Late lab reports lose 10% per day", "brainstorm", "Final Exam 25%", "Exams 60%", "Written Homework 11", "Module 6: Memory in Everyday Life", "Week 13: Source Credibility", "phaneritic", "Working memory", "Chain rule", "Chapter 12 Quiz", "Drive theory"]) expect(text).toContain(s);
  });

  it("every built ask's own checks find the true answer in the seed or fixture text it is about", () => {
    const seedText = JSON.stringify(defaultSeed);
    const guide = fs.readFileSync(path.join(__dirname, "..", "evals", "fixtures", "geology-study-guide.html"), "utf8");
    for (let i = 0; i < 300; i++) {
      for (const t of TASKS) {
        const a = t.build(rng(i));
        if (t.id === "worksheet" || t.id === "study-guide") continue; // checked above against their own keys
        for (const m of [...(a.expect.names ?? []), ...(a.expect.answers ?? [])]) expect(m.re.test(seedText) || m.re.test(guide), `${a.variant}: ${m.what}`).toBe(true);
      }
    }
  });

  it("numbers match the way Milo writes them, not inside bigger numbers", () => {
    expect(numberMention(-5).re.test("x = -5")).toBe(true);
    expect(numberMention(-5).re.test("x = −5.")).toBe(true);
    expect(numberMention(-5).re.test("x = -55")).toBe(false);
    expect(numberMention(36).re.test("y = 36")).toBe(true);
    expect(numberMention(36).re.test("y = 360")).toBe(false);
    expect(numberMention(36).re.test("1.36")).toBe(false);
    expect(numberMention(0.3).re.test("P(red) = 0.3")).toBe(true);
    expect(numberMention(0.3).re.test("P(red) = .3")).toBe(true);
    expect(numberMention(0.3).re.test("0.35")).toBe(false);
    expect(numberMention(2.4).re.test("z = 2.4")).toBe(true);
    expect(numberMention(31.4).re.test("about 31.4 cm")).toBe(true);
  });
});

const res = (id: string, status: ScenarioResult["status"], origin: ScenarioResult["origin"]): ScenarioResult => ({ id, status, failures: status === "FAIL" ? [{ label: "MISSING", why: "no answer" }] : [], judge: null, turns: [], events: [], seconds: 1, cost: { usd: 0.01, calls: 1, inTok: 1, outTok: 1, studentUsd: 0, judgeUsd: 0, miloUsd: 0.01 }, origin });

describe("crowd: report and scorecard", () => {
  const rs = [
    res("voice.due-today", "PASS", { kind: "student", seed: "s1", persona: "voice", task: "due", who: "nursing sophomore" }),
    res("esl.grade-psych", "FAIL", { kind: "student", seed: "s1", persona: "esl", task: "grade", who: "intl" }),
    res("terse.planning", "ABORTED", { kind: "student", seed: "s1", persona: "terse", task: "planning" }),
  ];

  it("per persona and per task pass counts; a case that never ran counts nowhere", () => {
    expect(groupCounts(rs)).toEqual({ "persona:esl": { pass: 0, total: 1 }, "persona:voice": { pass: 1, total: 1 }, "task:due": { pass: 1, total: 1 }, "task:grade": { pass: 0, total: 1 } });
    const lines = crowdLines(rs);
    expect(lines[0]).toBe("CROWD students 1/2 (1 not run), tricksters 0/0; failing: persona:esl, task:grade");
    expect(lines).toContain("GROUP persona:esl 0 1");
    expect(scoreTag(rs)).toBe("SCORE 1 3");
  });

  it("each result says who the student was, and an issue says how to replay it", () => {
    expect(resultLines(rs[1]).join("\n")).toContain("~ student esl (intl) doing grade, seed s1");
    expect(issueFor(rs[1], undefined, "").body).toContain("STUDENT_SEED=s1 STUDENT_ONLY=esl.grade-psych npm run eval:crowd");
  });

  it("the nightly status keeps the GROUP counts, the scorecard stores them, and a group that broke is WORSE", () => {
    const log = [...crowdLines(rs), "Crowd: 1/3 scenarios passed", scoreTag(rs)].join("\n");
    const s = st.status("crowd", 1, 60, log, "");
    expect(s.groups).toEqual({ "persona:esl": [0, 1], "persona:voice": [1, 1], "task:due": [1, 1], "task:grade": [0, 1] });
    expect(s.score).toBe("SCORE 1 3");
    const cur = rep.scorecard([s]);
    expect(cur.suites[0].groups).toEqual(s.groups);
    const prev = rep.scorecard([{ ...s, groups: { "persona:esl": [1, 1], "task:due": [1, 1] } }]);
    expect(rep.compare(prev, cur)).toContain("- crowd persona:esl: WORSE (passed last night)");
    expect(rep.compare(prev, cur).join("\n")).not.toContain("task:due");
  });
});
