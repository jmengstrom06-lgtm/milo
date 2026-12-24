// Spec S5: studyPlan.ts (pure). Numbers worked out by hand from the rules. Where the spec left a hole, the rule
// tested is marked "S5 RULE".
import { describe, expect, it } from "vitest";
import { dayPlan, examEstimate, freeMinutes, pickBank, topicReady, type BankItem, type DayPlan, type Ready } from "../src/main/studyPlan";
import { replay, type Answer, type TopicState } from "../src/main/studyStore";

const DAY = 86400e3;
const HOUR = 3600e3;
/** Monday Feb 22 2027, 10:00 on this computer's clock. */
const NOW = new Date(2027, 1, 22, 10, 0).getTime();
const at = (h: number, m = 0, day = 0) => new Date(2027, 1, 22 + day, h, m).getTime();

const state = (key: string, o: Partial<TopicState> = {}): TopicState => ({ key, name: key, right: 3, wrong: 1, last: NOW - DAY, stage: 3, missed: false, due: NOW + DAY, mastery: 0.8, ...o });
const T = (key: string, name = key) => ({ key, name });
const one = (o: Partial<TopicState>) => topicReady([T("a", "A")], [state("a", o)], NOW)[0];

describe("topicReady", () => {
  it("is 100 * mastery until it is due, then falls in a straight line to 0.6 at twice the step", () => {
    // stage 3 = 7 days
    expect(one({ due: NOW + DAY })).toMatchObject({ key: "a", name: "A", score: 80, due: false, answers: 4 });
    expect(one({ due: NOW })).toMatchObject({ score: 80, due: true });
    expect(one({ due: NOW - 3.5 * DAY }).score).toBe(72); // keep 0.9
    expect(one({ due: NOW - 7 * DAY }).score).toBe(64); // keep 0.8
    expect(one({ due: NOW - 14 * DAY }).score).toBe(48); // keep 0.6
    expect(one({ due: NOW - 40 * DAY }).score).toBe(48); // and no lower
    expect(one({ due: NOW - 3.5 * DAY, mastery: 0.73 }).score).toBe(66); // 65.7
    expect(one({ stage: 6, due: NOW - 60 * DAY, mastery: 0.9 }).score).toBe(72); // stage 6 = 60 days
  });
  it("a step is at least one day (a missed topic at stage 0)", () => {
    expect(one({ stage: 0, mastery: 0.5, due: NOW - DAY }).score).toBe(40);
    expect(one({ stage: 0, mastery: 0.5, due: NOW - 2 * DAY }).score).toBe(30);
  });
  it("no state or no mastery: not started. Topics stay in the map's order and take the map's names", () => {
    const r = topicReady([T("b", "Beta"), T("a", "Alpha"), T("constructor", "Constructor")], [state("a", { name: "old name" }), state("b", { mastery: null, right: 0, wrong: 0 }), state("zzz")], NOW);
    expect(r.map((x) => [x.name, x.score, x.answers])).toEqual([["Beta", null, 0], ["Alpha", 80, 4], ["Constructor", null, 0]]);
  });
});

const R = (name: string, score: number | null, o: Partial<Ready> & { missed?: boolean } = {}): Ready => ({ key: name.toLowerCase(), name, score, due: false, answers: score === null ? 0 : 6, ...o }) as Ready;

describe("examEstimate", () => {
  it("one range from the mean and the mean half width, rounded to 5", () => {
    // mean (80+40+35+60)/4 = 53.75; half (7.5+10+30+15)/4 = 15.625; 38.1 and 69.4
    expect(examEstimate([R("A", 80, { answers: 16 }), R("B", 40, { answers: 9 }), R("C", null), R("D", 60, { answers: 4 })])).toEqual({ low: 40, high: 70, answers: 29 });
  });
  it("half width is never under 5, the range stays inside 0 to 95 and is at least 10 wide", () => {
    expect(examEstimate([R("A", 50, { answers: 100 }), R("B", 50, { answers: 36 })])).toEqual({ low: 45, high: 55, answers: 136 });
    expect(examEstimate([R("A", 1, { answers: 100 })])).toEqual({ low: 0, high: 10, answers: 100 });
    // S5 RULE: at the top, high is held at 95 and low moves down to keep 10 between them
    expect(examEstimate([R("A", 99, { answers: 100 })])).toEqual({ low: 85, high: 95, answers: 100 });
  });
  it("nothing until half of the topics have 3 answers and there are 8 in all", () => {
    expect(examEstimate([])).toBeNull();
    const none = (n: string) => R(n, null);
    expect(examEstimate([R("A", 60, { answers: 10 }), R("B", 60, { answers: 10 }), R("C", 60, { answers: 2 }), none("D"), none("E")])).toBeNull();
    // mean (180 + 70)/5 = 50; half (17.32*3 + 60)/5 = 22.39
    expect(examEstimate([R("A", 60, { answers: 3 }), R("B", 60, { answers: 3 }), R("C", 60, { answers: 3 }), none("D"), none("E")])).toEqual({ low: 30, high: 70, answers: 9 });
    expect(examEstimate([R("A", 60, { answers: 4 }), R("B", 80, { answers: 3 })])).toBeNull();
    expect(examEstimate([R("A", 60, { answers: 4 }), R("B", 80, { answers: 4 })])).toEqual({ low: 55, high: 85, answers: 8 });
  });
});

describe("freeMinutes", () => {
  const now = at(14);
  const q = (o: Partial<Parameters<typeof freeMinutes>[0]> = {}) => freeMinutes({ now, events: [], due: [], ...o });
  const due = (title: string, dueAt: number, kind?: string) => ({ title, dueAt, kind });
  it("is the time to 22:00 around the calendar (15 minutes before and after each thing)", () => {
    expect(q()).toBe(480);
    expect(q({ events: [{ start: at(16), end: at(18) }] })).toBe(330);
    expect(q({ events: [{ start: at(13), end: at(23) }] })).toBe(0);
    expect(q({ events: [{ start: at(15, 0, 1), end: at(19, 0, 1) }] })).toBe(480);
    expect(q({ sleepHour: 20 })).toBe(360);
    expect(q({ now: at(22, 30) })).toBe(15); // S5 round 1, point 5: late, at most 15
  });
  it("takes off what is due before tomorrow noon, but not exams or quizzes, never under 0", () => {
    expect(q({ due: [due("Problem Set 3", at(23, 59))] })).toBe(360);
    expect(q({ due: [due("Discussion post", at(11, 59, 1))] })).toBe(450);
    expect(q({ due: [due("Problem Set 4", at(13, 0, 1))] })).toBe(480);
    expect(q({ due: [due("Midterm", at(9, 0, 1), "exam"), due("Quiz 3", at(23, 0), "quiz")] })).toBe(480);
    expect(q({ events: [{ start: at(14), end: at(21) }], due: [due("Final paper", at(23, 59))] })).toBe(0);
  });
});

type Exam = Parameters<typeof dayPlan>[0]["exams"][number];
const date = (days: number) => new Date(2027, 1, 22 + days, 14, 0).toISOString();
const READY = () => [R("Segmentation", 80), R("Pricing", 35, { due: true }), R("Break-even", null), R("Channel margins", 55)];
const exam = (o: Partial<Exam> & { days?: number } = {}): Exam => {
  const { days = 6, ...rest } = o;
  return { classId: "mkt1", className: "Marketing", exam: "Midterm", date: date(days), weight: 20, ready: READY(), ...rest };
};
const plan = (free: number | null, o: { exams?: Exam[]; size?: number } = {}) => dayPlan({ now: NOW, exams: o.exams ?? [exam()], free, size: o.size })!;
const sum = (p: DayPlan) => p.topics.reduce((n, t) => n + t.count, 0);
const dueQs = (p: DayPlan, ready: Ready[]) => p.topics.filter((t) => ready.find((r) => r.key === t.key)!.due).reduce((n, t) => n + t.count, 0);
const others = (p: DayPlan) => p.sizes.filter((s) => s !== p.minutes).sort((a, b) => a - b);

describe("dayPlan: which exam", () => {
  const scored = (...s: number[]) => s.map((x, i) => R(`T${i}`, x));
  const pick = (exams: Exam[]) => dayPlan({ now: NOW, exams, free: 100 })?.classId ?? null;
  it("only exams 0 to 21 days away with a topic", () => {
    expect(dayPlan({ now: NOW, exams: [], free: 100 })).toBeNull();
    expect(pick([exam({ days: 22 })])).toBeNull();
    expect(pick([exam({ days: -1 })])).toBeNull();
    expect(pick([exam({ ready: [] })])).toBeNull();
    expect(dayPlan({ now: NOW, exams: [exam({ days: 21 })], free: 100 })).toMatchObject({ days: 21, date: date(21), exam: "Midterm", className: "Marketing" });
    expect(dayPlan({ now: NOW, exams: [exam({ days: 0 })], free: 100 })!.days).toBe(0);
  });
  it("the most to gain per day: (100 - average) * weight (20 when unknown) / (days + 1)", () => {
    const a = exam({ classId: "a", ready: scored(50, 50), weight: 20, days: 6 }); // 142.9
    const b = exam({ classId: "b", ready: scored(80, 80), weight: 40, days: 3 }); // 200
    expect(pick([a, b])).toBe("b");
    // not started counts 0: (100 - 40) * 20 / 2 = 600 against (100 - 20) * 20 / 7 = 229
    const c = exam({ classId: "c", ready: [R("x", 80), R("y", null)], days: 1, weight: null });
    expect(pick([exam({ classId: "d", ready: scored(20) }), c])).toBe("c");
  });
  it("a tie goes to the nearer date, then the class name", () => {
    const near = exam({ classId: "near", className: "Zoology", ready: scored(80), weight: 40, days: 3 }); // 200
    const far = exam({ classId: "far", className: "Art", ready: [R("x", null)], weight: null, days: 9 }); // 200
    expect(pick([far, near])).toBe("near");
    expect(pick([exam({ classId: "z", className: "Zoology" }), exam({ classId: "a", className: "Art" })])).toBe("a");
  });
});

/** S5 RULE: "count = 4, 10, 32" wins over "75 seconds each, rounded down", which would make 12 minutes 9. */
const COUNT: Record<number, number> = { 5: 4, 12: 10, 40: 32 };

describe("dayPlan: size", () => {
  it("12 when it fits, else 5; 40 only when asked; a size that does not fit is not offered", () => {
    expect(plan(300)).toMatchObject({ minutes: 12, count: 10, fits: true, full: false });
    expect(others(plan(300))).toEqual([5, 40]);
    expect(others(plan(40))).toEqual([5, 40]);
    expect(others(plan(39))).toEqual([5]);
    expect(plan(12)).toMatchObject({ minutes: 12, count: 10 });
    expect(plan(11)).toMatchObject({ minutes: 5, count: 4, fits: true });
    expect(others(plan(11))).toEqual([]);
    expect(plan(5)).toMatchObject({ minutes: 5, count: 4, full: false });
  });
  it("asked: that size, or the largest that fits", () => {
    expect(plan(100, { size: 40 })).toMatchObject({ minutes: 40, count: 32 });
    expect(plan(100, { size: 5 })).toMatchObject({ minutes: 5, count: 4 });
    expect(plan(30, { size: 40 })).toMatchObject({ minutes: 12, count: 10 });
    expect(plan(8, { size: 12 })).toMatchObject({ minutes: 5, count: 4 });
    for (const [free, size] of [[100, 40], [30, 40], [8, 12]]) expect(sum(plan(free, { size }))).toBe(plan(free, { size }).count);
  });
  it("under 5 minutes free: the day is full", () => {
    for (const free of [4, 0]) {
      expect(plan(free)).toMatchObject({ full: true, count: 0, sizes: [] });
      expect(plan(free, { size: 40 })).toMatchObject({ full: true, count: 0 });
      expect(sum(plan(free))).toBe(0);
    }
  });
  it("calendar not read: 12 (or what is asked), and no claim that it fits", () => {
    expect(plan(null)).toMatchObject({ minutes: 12, count: 10, fits: false, full: false });
    expect(plan(null, { size: 40 })).toMatchObject({ minutes: 40, count: 32, fits: false });
  });
  it("S5 RULE: on the exam's day the plan is 5 minutes unless more is asked (the card says so)", () => {
    expect(plan(300, { exams: [exam({ days: 0 })] })).toMatchObject({ days: 0, minutes: 5, count: 4 });
    expect(plan(300, { exams: [exam({ days: 0 })], size: 12 })).toMatchObject({ minutes: 12, count: 10 });
  });
});

describe("dayPlan: topics and words", () => {
  it("S5 Addition 9: due, then started under 80, then not started, then the strong ones; at least 2 each and they add up", () => {
    const p = plan(300);
    const names = p.topics.map((t) => t.name);
    expect(names.slice(0, 2)).toEqual(["Pricing", "Channel margins"]);
    expect(["Pricing", "Channel margins", "Break-even", "Segmentation"].slice(0, names.length)).toEqual(names);
    expect(p.topics.map((t) => t.why).slice(0, 2)).toEqual(["due", "weak"]);
    expect(sum(p)).toBe(10);
    expect(p.topics.every((t) => t.count >= 2)).toBe(true);
    const all = plan(300, { size: 40 }).topics;
    expect(all.map((t) => t.name)).toEqual(["Pricing", "Channel margins", "Break-even", "Segmentation"]);
    expect([all[0].why, all[1].why, all[2].why]).toEqual(["due", "weak", "new"]);
  });
  it("S5 Addition 9: 80 is strong, 79 is not; a topic never started comes before every strong one", () => {
    const ready = [R("Strong", 80), R("New", null), R("Almost", 79)];
    expect(plan(300, { exams: [exam({ ready })], size: 40 }).topics.map((t) => t.name)).toEqual(["Almost", "New", "Strong"]);
  });
  it("5 minutes hold at most 2 topics", () => {
    const p = plan(8);
    expect(p.topics.map((t) => [t.name, t.count])).toEqual([["Pricing", 2], ["Channel margins", 2]]);
  });
  it("at most 60 percent on due topics when there are others", () => {
    const ready = [...[10, 20, 30, 40, 45].map((s) => R(`Due ${s}`, s, { due: true })), R("Weak", 50), R("New", null)];
    for (const [size, count, max] of [[5, 4, 2], [12, 10, 6], [40, 32, 19]]) {
      const p = plan(300, { exams: [exam({ ready })], size });
      expect(sum(p)).toBe(count);
      expect(dueQs(p, ready)).toBeLessThanOrEqual(max);
      expect(dueQs(p, ready)).toBeGreaterThanOrEqual(2);
      expect(p.topics[0].name).toBe("Due 10");
    }
  });
  it("all due: due topics take it all", () => {
    const ready = [R("A", 10, { due: true }), R("B", 20, { due: true })];
    expect(sum(plan(300, { exams: [exam({ ready })] }))).toBe(10);
  });
  it("S5 RULE: among due topics a missed one comes first (Ready.missed)", () => {
    const ready = [R("Low", 20, { due: true }), R("Missed", 40, { due: true, missed: true }), R("Other", 90)];
    expect(plan(300, { exams: [exam({ ready })] }).topics.map((t) => t.name).slice(0, 2)).toEqual(["Missed", "Low"]);
    // and topicReady says which ones were missed
    expect(one({ missed: true, due: NOW - DAY })).toMatchObject({ missed: true });
  });
  it("says the exam and the two that need it most", () => {
    expect(plan(300).line).toBe("Marketing midterm in 6 days");
    expect(plan(300, { exams: [exam({ days: 0 })] }).line).toBe("Marketing midterm today");
    expect(plan(300, { exams: [exam({ days: 1 })] }).line).toBe("Marketing midterm tomorrow");
    expect(plan(300).focus.toLowerCase()).toBe("pricing and channel margins need it most.");
    expect(plan(300).focus).toMatch(/^Pricing /);
    expect(plan(300, { exams: [exam({ ready: [R("Pricing", 35)] })] }).focus).toBe("Pricing needs it most.");
  });
});

const item = (id: string, skill: string, o: Partial<BankItem> = {}): BankItem => ({ id, kind: "problem", skill, prompt: `Question ${id}?`, answer: "1", hint: "", steps: [], graph: null, src: null, checked: "second", ...o }) as BankItem;
const bankPlan = (...t: [string, number][]) => ({ topics: t.map(([name, count]) => ({ key: name.toLowerCase(), name, count, why: "weak" })), count: t.reduce((n, x) => n + x[1], 0) }) as unknown as DayPlan;

describe("pickBank (S5 RULE: BankItem = ClassItem & { missed?: last answer was wrong; answeredAt?: when })", () => {
  const ids = (l: BankItem[]) => l.map((x) => x.id);
  it("only checked items of the plan's topics, at most half of each topic's count", () => {
    const items = [...["a", "b", "c", "d", "e"].map((i) => item(i, "Pricing")), item("none", "Segmentation", { checked: "none" }), item("s1", "segmentation"), item("other", "Break-even")];
    const got = ids(pickBank(items, bankPlan(["Pricing", 6], ["Segmentation", 4]), NOW));
    expect(got).toHaveLength(4);
    expect(got.filter((i) => "abcde".includes(i))).toHaveLength(3);
    expect(got).toContain("s1");
    expect(got).not.toContain("none");
    expect(got).not.toContain("other");
    expect(pickBank(items, bankPlan(["Pricing", 5]), NOW)).toHaveLength(2);
  });
  it("missed ones first, none answered in the last 20 hours", () => {
    const items = [
      item("new1", "Pricing"),
      item("right", "Pricing", { answeredAt: NOW - 3 * DAY, missed: false }),
      item("fresh-miss", "Pricing", { answeredAt: NOW - HOUR, missed: true }),
      item("fresh", "Pricing", { answeredAt: NOW - 19 * HOUR }),
      item("miss1", "Pricing", { answeredAt: NOW - 21 * HOUR, missed: true }),
      item("miss2", "Pricing", { answeredAt: NOW - 5 * DAY, missed: true }),
    ];
    expect(ids(pickBank(items, bankPlan(["Pricing", 4]), NOW)).sort()).toEqual(["miss1", "miss2"]);
    const all = ids(pickBank(items, bankPlan(["Pricing", 20]), NOW));
    expect(all.slice(0, 2).sort()).toEqual(["miss1", "miss2"]);
    expect(all.sort()).toEqual(["miss1", "miss2", "new1", "right"]);
  });
  it("never the same prompt twice", () => {
    const items = [item("a", "Pricing", { prompt: "What is a margin?" }), item("b", "Pricing", { prompt: "What is a margin?" }), item("c", "Segmentation", { prompt: "What is a margin?" })];
    expect(pickBank(items, bankPlan(["Pricing", 8], ["Segmentation", 8]), NOW)).toHaveLength(1);
  });
});

describe("300 made-up days (seeded)", () => {
  let seed = 20261223;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(rnd() * n);
  const NAMES = ["Pricing", "Segmentation", "Break-even", "Channel margins", "Targeting", "Positioning", "Promotion", "Branding"];
  it("never longer than the free time, counts add up, due and weak first, every answer shows", () => {
    for (let day = 0; day < 300; day++) {
      const names = NAMES.slice(0, 1 + int(8));
      const topics = names.map((n) => T(n.toLowerCase(), n));
      const log: Answer[] = [];
      for (const t of topics) if (rnd() < 0.75) for (let i = 1 + int(12); i > 0; i--) log.push({ t: NOW - int(60 * 24) * HOUR, k: t.key, r: rnd() < 0.6 ? 1 : 0 });
      const logs = (l: Answer[]) => [{ dev: "d", classId: "mkt1", updated: 1, names: {}, old: {}, log: l }];
      const ready = topicReady(topics, replay(logs(log), NOW), NOW);
      const free = rnd() < 0.2 ? null : int(rnd() < 0.5 ? 45 : 400);
      const size = rnd() < 0.5 ? undefined : [5, 12, 40][int(3)];
      const p = dayPlan({ now: NOW, exams: [exam({ ready, days: int(22) })], free, size })!;
      const why = JSON.stringify({ day, free, size, ready, p });
      expect(p, why).not.toBeNull();
      if (free !== null) {
        expect(p.full, why).toBe(free < 5);
        if (!p.full) expect(p.minutes, why).toBeLessThanOrEqual(free);
        expect(p.sizes.every((s) => s <= free), why).toBe(true);
      }
      expect(sum(p), why).toBe(p.count);
      if (p.full) {
        expect(p.count, why).toBe(0);
        continue;
      }
      expect(p.count, why).toBe(COUNT[p.minutes]);
      expect(p.topics.every((t) => t.count >= 2), why).toBe(true);
      expect(new Set(p.topics.map((t) => t.key)).size, why).toBe(p.topics.length);
      const picked = p.topics.map((t) => ready.find((r) => r.key === t.key)!);
      const left = ready.filter((r) => !picked.includes(r));
      // S5 Addition 9: due, then started under 80, then not started, then the strong ones; inside a group the lowest first
      const rank = (r: Ready) => (r.due ? 0 : r.score === null ? 2 : r.score < 80 ? 1 : 3);
      expect(picked.map(rank), why).toEqual(picked.map(rank).sort());
      const rest = picked.filter((r) => !r.due);
      const before = (a: Ready, b: Ready) => rank(a) < rank(b) || (rank(a) === rank(b) && (a.score ?? 0) <= (b.score ?? 0));
      for (let i = 1; i < rest.length; i++) expect(before(rest[i - 1], rest[i]), why).toBe(true);
      // and no topic left out comes before one that is in
      for (const u of left.filter((r) => !r.due)) expect(rest.every((r) => before(r, u)), why).toBe(true);
      if (ready.some((r) => r.due)) expect(picked.some((r) => r.due), why).toBe(true);
      if (ready.some((r) => !r.due && (r.score === null || r.score < 50))) expect(dueQs(p, ready), why).toBeLessThanOrEqual(Math.floor(p.count * 0.6));
      // one more answer changes that topic's row, and no other
      const k = topics[int(topics.length)].key;
      const next = topicReady(topics, replay(logs([...log, { t: NOW, k, r: rnd() < 0.5 ? 1 : 0 }]), NOW), NOW);
      for (const r of ready) {
        const n = next.find((x) => x.key === r.key)!;
        if (r.key === k) expect(n, why).not.toEqual(r);
        else expect(n, why).toEqual(r);
      }
      const est = examEstimate(next);
      if (est) {
        expect(est.low % 5 === 0 && est.high % 5 === 0 && est.low >= 0 && est.high <= 95 && est.high - est.low >= 10, why).toBe(true);
      }
    }
  });
});
