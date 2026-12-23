// Spec S6: Milo teaches from the stored guide or topic. The pure rules of src/main/studyLesson.ts, with a fake writer
// and second reader and passed-in clocks. Every expected value is worked out by hand.
//
// The spec gives the names; these shapes are the test writer's (the spec left them open):
//   sectionsFor({ ix, guide?: { title, body }, topic?: { name, detail, pieces } }) => { general, sections: SectionPlan[] }
//   SectionPlan = { title, key, pieces: string[], outline: string[] }   (a Course holds no pages or outline, so
//   makeSection(course, i, deps) gets them in deps: ItemDeps & { ix, plan }; a retelling is a section that already has a set)
//   nextStep(course) => { step: "stay" | "again" } | { step: "next" | "finished", missed }
//   resumeOf(libraryItems, now) => { id, line, ... } | null
//   withProgress(data, progress) => data    (what the window saves after every point and answer)
//   fitLesson(data) => data                 (the size rule)
import { describe, expect, it } from "vitest";
import { fitLesson, makeSection, nextStep, resumeOf, sectionsFor, withProgress, type Course, type CourseSection } from "../src/main/studyLesson";
import { guideBody } from "../src/main/classGuide";
import { cutPieces, type ClassIndex, type FileEntry } from "../src/main/materialIndex";
import type { ItemDeps } from "../src/main/studyItems";
import { cleanProgress, type StudyProgress, type StudyResult } from "../src/renderer/kit/studyProgress";

const NOW = new Date(2026, 11, 23, 10, 0).getTime();
const DAY = 86_400_000;
const tidy = (s: string) => s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();

const entry = (key: string, title: string, pages: string[]): FileEntry => ({ key, title, path: "", url: key, stamp: "s", at: 1, status: "ok", why: "", pieces: cutPieces(key, { kind: "pdf", pages }), units: [], source: "d2l" });
const index = (...files: FileEntry[]): ClassIndex => ({ v: 1, classId: "acct1", at: 1, more: 0, files });
const FIFO = "FIFO sends the oldest inventory costs to cost of goods sold first.";
const LIFO = "LIFO sends the newest inventory costs to cost of goods sold first.";
const IX = index(entry("/ch6.pdf", "Ch 6 Slides", [`Inventory cost flow\n${FIFO}`, `The other order\n${LIFO}`]));
const PIECES = IX.files[0].pieces;

// ---------------------------------------------------------------- where the sections come from
describe("sectionsFor a study guide", () => {
  const guide = (body: string) => sectionsFor({ ix: IX, guide: { title: "Accounting: Exam 2 study guide", body } });
  it("one section per '## ' heading, its points as the outline; the Sources line is no point", () => {
    const body = guideBody({ examLine: "Your next Accounting exam is Exam 2.", className: "Accounting", sources: ["Ch 6 Slides"], sections: [{ topic: "Inventory cost flow", points: ["FIFO takes the oldest first", "LIFO takes the newest first"] }, { topic: "Bank reconciliations", points: ["Subtract outstanding checks"] }] });
    const r = guide(body);
    expect(r.general).toBe(false);
    expect(r.sections.map((s) => s.title)).toEqual(["Inventory cost flow", "Bank reconciliations"]);
    expect(r.sections[0].outline.join("\n")).toContain("FIFO takes the oldest first");
    expect(r.sections[0].outline.join("\n")).toContain("LIFO takes the newest first");
    expect(r.sections[0].outline.join("\n")).not.toContain("outstanding");
    expect(JSON.stringify(r.sections)).not.toMatch(/Sources:|Your next Accounting exam/);
    expect(new Set(r.sections.map((s) => s.key)).size).toBe(2);
  });
  it("odd headings: a heading with no points is left out, Windows line ends, spaces, no '#' in a title", () => {
    const body = "Intro line\r\n\r\n##   Cost   flow  \r\n- first point\r\n\r\n### A smaller heading\r\n- deeper point\r\n\r\n## Nothing under me\r\n\r\n## Only sources\r\nSources: a.pdf\r\n## Last: (odd) one?\r\n- last point\r\nSources: Ch 6 Slides";
    const titles = guide(body).sections.map((s) => s.title.replace(/\s+/g, " "));
    expect(titles[0]).toBe("Cost flow");
    expect(titles[titles.length - 1]).toBe("Last: (odd) one?");
    expect(titles).not.toContain("Nothing under me");
    expect(titles).not.toContain("Only sources");
    expect(titles.join(" ")).not.toContain("#");
  });
  it("at most 12, the first ones in the guide's order", () => {
    const body = Array.from({ length: 15 }, (_, k) => `## Heading ${k + 1}\n- point ${k + 1}\n`).join("\n");
    expect(guide(body).sections.map((s) => s.title)).toEqual(Array.from({ length: 12 }, (_, k) => `Heading ${k + 1}`));
  });
  it("nothing to teach from: one general section, said so", () => {
    for (const body of ["", "Just a line with no headings.", "## Empty\n\n## Also empty\nSources: a.pdf"]) {
      const r = guide(body);
      expect([r.general, r.sections.length], body).toEqual([true, 1]);
      expect(r.sections[0].title.length).toBeGreaterThan(0);
      expect(r.sections[0].pieces).toEqual([]);
    }
  });
});

describe("sectionsFor an exam topic", () => {
  const page = (first: string, k: number) => `${first}\nPage ${k} says more about inventory cost flow.`;
  const two = index(
    entry("/a.pdf", "Ch 6 Slides", Array.from({ length: 7 }, (_, k) => page(`Cost layers ${k}`, k))),
    entry("/b.pdf", "Ch 6 Notes", Array.from({ length: 7 }, (_, k) => page(`Shrinkage notes ${k}`, k))),
  );
  const all = two.files.flatMap((f) => f.pieces);
  const topic = (pieces: string[]) => ({ name: "Inventory cost flow", detail: "FIFO, LIFO", pieces });
  it("at most 5 sections of at most 6 pieces, grouped by file in page order, no piece twice", () => {
    const shuffled = [all[8], all[1], all[0], all[13], all[7], all[2], all[9], all[3], all[10], all[4], all[11], all[5], all[12], all[6]];
    const r = sectionsFor({ ix: two, topic: topic(shuffled.map((p) => p.id)) });
    expect(r.general).toBe(false);
    expect(r.sections.length).toBeLessThanOrEqual(5);
    const got = r.sections.flatMap((s) => s.pieces);
    expect([...got].sort()).toEqual(all.map((p) => p.id).sort());
    for (const s of r.sections) {
      expect(s.pieces.length).toBeLessThanOrEqual(6);
      expect(new Set(s.pieces.map((id) => id.split("#")[0])).size).toBe(1);
      const places = s.pieces.map((id) => all.findIndex((p) => p.id === id));
      expect(places).toEqual([...places].sort((a, b) => a - b));
      expect(s.title).toBe(two.files.flatMap((f) => f.pieces).find((p) => p.id === s.pieces[0])!.text.split("\n")[0]);
    }
  });
  it("very many pieces: still at most 5 sections of 6", () => {
    const big = index(entry("/big.pdf", "Big", Array.from({ length: 60 }, (_, k) => page(`Slide title ${k}`, k))));
    const r = sectionsFor({ ix: big, topic: topic(big.files[0].pieces.map((p) => p.id)) });
    expect(r.sections.length).toBeLessThanOrEqual(5);
    expect(r.sections.every((s) => s.pieces.length >= 1 && s.pieces.length <= 6)).toBe(true);
  });
  it("a first line that is too long or too short is no title: 'Part N'", () => {
    for (const first of ["x".repeat(30) + " " + "y".repeat(40), "6"]) {
      const ix = index(entry("/c.pdf", "C", [page(first, 1)]));
      const [s] = sectionsFor({ ix, topic: topic([ix.files[0].pieces[0].id]) }).sections;
      expect(s.title).toMatch(/^Part \d+$/);
    }
  });
  it("no pieces, pieces that are gone, or no index: one general section", () => {
    for (const q of [{ ix: two, pieces: [] as string[] }, { ix: two, pieces: ["/gone.pdf#p1"] }, { ix: null, pieces: [all[0].id] }]) {
      const r = sectionsFor({ ix: q.ix, topic: topic(q.pieces) });
      expect([r.general, r.sections.length, r.sections[0].pieces]).toEqual([true, 1, []]);
    }
  });
});

// ---------------------------------------------------------------- one section
type Ask = Parameters<ItemDeps["write"]>[0];
const item = (k: string, o: Record<string, unknown> = {}) => ({ kind: "card", skill: "Basics", prompt: `Which inventory costs leave first, case ${k}?`, answer: "the oldest ones", hint: "", steps: [{ say: "Think it over.", write: "Think it over." }], source: "S1", quote: FIFO, ...o });
const point = (say: string, o: Record<string, unknown> = {}) => ({ say, write: say, source: "S1", quote: FIFO, ...o });
const TRUE = point("FIFO sends the oldest inventory costs out first.");
const WRONG = point("WRONG: FIFO sends the newest inventory costs out first.");
const MADE_UP = point("Inventory costs can be tracked in layers.", { quote: "A purple frog invented every inventory layer there is." });
const UNCLEAR = point("UNCLEAR: inventory costs are always better tracked by hand.");

function fakes(points: object[], o: Partial<ItemDeps> = {}) {
  const seen = { write: [] as Ask[], asked: [] as string[] };
  let n = 0;
  const d = {
    write: async (w: Ask) => {
      seen.write.push(w);
      n++;
      const tag = w.material[0]?.tag ?? "none";
      const items = ["a", "b", "c"].map((k, j) => item(`${"xyzuvw"[n % 6]}${k}`, { source: tag, ...(j ? {} : { worked: true }) }));
      return { ok: true as const, data: { title: "Set", subject: "Accounting", say: "", lesson: { points: points.map((p: any) => ({ ...p, source: tag })) }, items } as any };
    },
    read: async (x: any) => {
      seen.asked.push(JSON.stringify(x));
      return { ok: true as const, data: x.items.map((i: any) => ({ n: i.n, answer: /UNCLEAR/.test(i.prompt) ? "unclear" : /WRONG/.test(i.prompt) ? "wrong" : points.some((p: any) => i.prompt.includes(p.say)) ? "supported" : "the oldest ones" })) };
    },
    same: async (x: any) => ({ ok: true as const, data: x.items.map((i: any) => ({ n: i.n, verdict: "same" as const })) }),
    math: async () => ({ status: "not_math" as const }),
    allowed: () => true,
    log: () => {},
    ...o,
  } as ItemDeps;
  return { d, seen };
}
const PLAN = { title: "Inventory cost flow", key: "inventory cost flow", pieces: PIECES.map((p) => p.id), outline: ["FIFO takes the oldest first"] };
const blank = (title: string, o: Partial<CourseSection> = {}): CourseSection => ({ title, key: title.toLowerCase(), status: "todo", set: null, progress: null, retaught: 0, ...o });
const course = (sections: CourseSection[], i = 0): Course => ({ v: 1, from: { kind: "topic", id: "t", title: "Inventory cost flow" }, i, sections });
const made = async (points: object[], o: { c?: Course; ix?: ClassIndex | null; plan?: typeof PLAN; deps?: Partial<ItemDeps> } = {}) => {
  const f = fakes(points, o.deps);
  const r = await makeSection(o.c ?? course([blank(PLAN.title, { status: "now" })]), 0, { ...f.d, ix: o.ix === undefined ? IX : o.ix, plan: o.plan ?? PLAN });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return { set: (r as any).data, seen: f.seen };
};
/** Every point shown is from the files (its quote really stands in that piece) or is General. */
const honest = (points: any[], ix: ClassIndex) => {
  const all = new Map(ix.files.flatMap((f) => f.pieces).map((p) => [p.id, p.text]));
  for (const p of points) {
    expect(p.src === null || (all.has(p.src.piece) && tidy(all.get(p.src.piece)!).includes(tidy(p.src.quote)) && !!p.src.label), JSON.stringify(p)).toBe(true);
  }
};

describe("makeSection", () => {
  it("a learn set of 3 about this section, from this section's pages and the guide's outline", async () => {
    const { seen } = await made([TRUE, TRUE, TRUE]);
    const w = seen.write[0];
    expect([w.mode, w.count]).toEqual(["learn", 3]);
    expect(w.request).toContain("teach Inventory cost flow");
    expect(w.topics.join(" ")).toContain("Inventory cost flow");
    expect(w.material.length).toBeGreaterThan(0);
    for (const m of w.material) expect(PLAN.pieces).toContain(m.piece.id);
    expect(JSON.stringify(w)).toContain("FIFO takes the oldest first");
  });
  it("a class point has a receipt that stands in its piece, else it is General", async () => {
    const { set } = await made([TRUE, MADE_UP, point("The other order is LIFO.", { quote: LIFO })]);
    expect(set.lesson.points).toHaveLength(3);
    honest(set.lesson.points, IX);
    expect(set.lesson.points[0].src.quote).toContain("FIFO sends the oldest");
    expect(set.lesson.points[1].src).toBeNull();
    honest(set.items, IX);
  });
  it("a point the second reader calls wrong is never shown; an unclear one is never called the files'", async () => {
    const { set, seen } = await made([TRUE, WRONG, UNCLEAR, MADE_UP]);
    expect(seen.asked.join(" ")).toContain("WRONG:");
    expect(JSON.stringify(set)).not.toContain("WRONG:");
    for (const p of set.lesson.points) if (/UNCLEAR/.test(p.say)) expect(p.src).toBeNull();
    honest(set.lesson.points, IX);
  });
  it("every point wrong: the section is still taught, and nothing of the lesson claims the files", async () => {
    const { set } = await made([WRONG, WRONG, WRONG]);
    expect(JSON.stringify(set)).not.toContain("WRONG:");
    expect((set.lesson?.points ?? []).every((p: any) => p.src === null)).toBe(true);
    expect(set.items.length).toBeGreaterThan(0);
  });
  it("never more than 6 points", async () => {
    const eight = Array.from({ length: 8 }, (_, k) => point(`Point ${"abcdefgh"[k]}: FIFO sends the oldest inventory costs out first.`));
    const { set } = await made(eight);
    expect(set.lesson.points.length).toBeGreaterThanOrEqual(3);
    expect(set.lesson.points.length).toBeLessThanOrEqual(6);
  });
  it("files off: no class words to the writer, every point General", async () => {
    const { set, seen } = await made([TRUE, TRUE, TRUE], { deps: { allowed: () => false } });
    expect(seen.write[0].material).toEqual([]);
    expect(seen.asked.join(" ")).not.toContain(LIFO);
    expect(set.lesson.points.every((p: any) => p.src === null)).toBe(true);
    expect(set.items.every((i: any) => i.src === null)).toBe(true);
  });
  it("told a second time: differently, with a different example, and never the same questions", async () => {
    const first = await made([TRUE, TRUE, TRUE]);
    const again = await made([TRUE, TRUE, TRUE], { c: course([blank(PLAN.title, { status: "now", set: first.set, retaught: 1 })]) });
    const w = again.seen.write[0];
    expect(w.request).toContain("teach Inventory cost flow");
    expect(w.request).toMatch(/differen/i);
    for (const i of first.set.items) expect(w.avoid).toContain(i.prompt);
  });
});

// ---------------------------------------------------------------- what comes next
const ok: StudyResult = { correct: true, answer: "a", feedback: "Yes." };
const no: StudyResult = { correct: false, answer: "b", feedback: "Not quite." };
const prog = (o: Partial<StudyProgress> = {}): StudyProgress => ({ i: 0, lesson: -1, results: [], left: null, finished: false, at: NOW, ...o });
const points = [1, 2, 3].map((k) => ({ say: `Point ${k}`, write: `Point ${k}`, src: null, checked: "second" }));
/** A learn set: item 0 is the worked example (never answered), the rest are questions. */
const setOf = (tag: string, questions = 2, o: { prompt?: string; steps?: string } = {}) =>
  ({
    title: tag,
    subject: "Accounting",
    say: "",
    note: "",
    fromClass: false,
    topics: [tag],
    lesson: { points },
    items: Array.from({ length: questions + 1 }, (_, k) => ({ id: `${tag}-${k}`, kind: "problem", skill: tag, prompt: `${o.prompt ?? ""}${tag} question ${k}?`, answer: "a", hint: "", steps: o.steps ? [{ say: o.steps, write: o.steps }] : [], graph: null, src: null, checked: "second", worked: k === 0 })),
  }) as any;
const now = (results: StudyResult[], o: { retaught?: number; finished?: boolean; last?: boolean; none?: boolean } = {}) => {
  const s = blank("A", { status: "now", set: setOf("A", Math.max(2, results.length - 1)), progress: o.none ? null : prog({ i: 2, results, finished: !!o.finished }), retaught: o.retaught ?? 0 });
  return course(o.last ? [blank("Z", { status: "done" }), s] : [s, blank("B")], o.last ? 1 : 0);
};

describe("nextStep", () => {
  it.each([
    ["all right", now([null, ok, ok]), { step: "next", missed: false }],
    ["one wrong, a right different example", now([null, no, ok, ok]), { step: "next", missed: false }],
    // the spec names "one wrong with a right retry" and "two or more wrong"; one wrong alone is under two: go on
    ["one wrong, no retry", now([null, ok, no]), { step: "next", missed: false }],
    ["two wrong, first time", now([null, no, no]), { step: "again" }],
    ["a wrong one and a wrong retry", now([null, no, ok, no]), { step: "again" }],
    ["two wrong, already told twice", now([null, no, no], { retaught: 1 }), { step: "next", missed: true }],
    ["a question still open", now([null, ok]), { step: "stay" }],
    ["only the lesson so far", now([], {}), { step: "stay" }],
    ["nothing yet", now([], { none: true }), { step: "stay" }],
    ["the set was finished with one skipped", now([null, ok, null], { finished: true }), { step: "next", missed: false }],
    ["the last section", now([null, ok, ok], { last: true }), { step: "finished", missed: false }],
    ["the last section, missed twice", now([null, no, no], { last: true, retaught: 1 }), { step: "finished", missed: true }],
    ["the last section, first miss", now([null, no, no], { last: true }), { step: "again" }],
  ])("%s", (_name, c, want) => {
    expect(nextStep(c as Course)).toMatchObject(want);
    // pure: the same after a restart, and nothing changed by asking
    const copy = JSON.parse(JSON.stringify(c));
    expect(nextStep(copy)).toMatchObject(want);
    expect(copy).toEqual(JSON.parse(JSON.stringify(c)));
  });
});

// ---------------------------------------------------------------- the place
const TITLES = ["Inventory cost flow", "Cash and bank reconciliations", "Receivables", "Merchandising"];
const lesson = (i = 0) => {
  const sections = TITLES.map((t, k) => blank(t, { status: k < i ? "done" : k === i ? "now" : "todo", set: k <= i ? setOf(t) : null }));
  return { set: sections[i].set!, mode: "learn" as const, progress: null, course: course(sections, i) };
};
const libItem = (id: string, data: unknown, updated = NOW) => ({ id, classId: "acct1", app: "study" as const, title: "Lesson", created: updated - DAY, updated, data });

describe("withProgress: the place is kept with the lesson", () => {
  it("on the set beside the course and on section i; the rest is as it was; null clears both", () => {
    const d = lesson(1);
    const p = prog({ i: 2, results: [null, ok] });
    const got = withProgress(d, p);
    expect(got.progress).toEqual(p);
    expect(got.course.sections[1].progress).toEqual(p);
    expect(got.set).toEqual(got.course.sections[1].set);
    expect([got.mode, got.course.i, got.course.from]).toEqual(["learn", 1, d.course.from]);
    for (const k of [0, 2, 3]) expect(got.course.sections[k]).toEqual(d.course.sections[k]);
    expect(withProgress(got, null).progress).toBeNull();
    expect(withProgress(got, null).course.sections[1].progress).toBeNull();
    expect(d.progress).toBeNull(); // pure
  });
});

describe("resumeOf", () => {
  const LINE = "Last time we stopped at Cash and bank reconciliations, part 2 of 4.";
  it("the unfinished lesson and where it stopped, also one not yet started on", () => {
    expect(resumeOf([libItem("l1", lesson(1))] as any, NOW)).toMatchObject({ id: "l1", line: LINE });
    expect(resumeOf([libItem("l1", lesson(0))] as any, NOW)!.line).toBe("Last time we stopped at Inventory cost flow, part 1 of 4.");
    expect(resumeOf(JSON.parse(JSON.stringify([libItem("l1", lesson(1))])), NOW)).toMatchObject({ id: "l1", line: LINE });
  });
  it("the newest one, whatever order they come in", () => {
    const items = [libItem("old", lesson(3), NOW - 5 * DAY), libItem("new", lesson(1), NOW - DAY), libItem("older", lesson(0), NOW - 9 * DAY)];
    expect(resumeOf(items as any, NOW)!.id).toBe("new");
    expect(resumeOf([...items].reverse() as any, NOW)!.id).toBe("new");
  });
  it("30 days, then no longer", () => {
    expect(resumeOf([libItem("a", lesson(1), NOW - 29 * DAY)] as any, NOW)).not.toBeNull();
    expect(resumeOf([libItem("a", lesson(1), NOW - 31 * DAY)] as any, NOW)).toBeNull();
  });
  it("a finished lesson, a plain study set, another app and broken data are no lesson; never throws", () => {
    const done = lesson(3);
    done.course.sections[3].status = "done";
    const items = [libItem("done", done), libItem("plain", { set: setOf("x"), mode: "practice" }), libItem("bare", setOf("x")), libItem("null", null), libItem("junk", { course: { v: 1, sections: "no" } }), libItem("empty", { course: { v: 1, i: 0, sections: [] } }), { ...libItem("sk", lesson(1)), app: "sketch" }];
    expect(resumeOf(items as any, NOW)).toBeNull();
    expect(resumeOf([], NOW)).toBeNull();
  });
});

// ---------------------------------------------------------------- the size rule
describe("fitLesson: under 380,000 bytes", () => {
  const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x));
  const big = (o: { prompt?: string; steps?: string }) => {
    const results = [null, ok, no];
    const sections = [0, 1, 2, 3, 4, 5].map((k) => blank(`S${k}`, { status: k < 4 ? "done" : k === 4 ? "now" : "todo", set: k <= 4 ? setOf(`S${k}`, 2, k < 4 ? o : {}) : null, progress: k < 4 ? prog({ i: 2, results, finished: true }) : null }));
    return { set: sections[4].set!, mode: "learn" as const, progress: prog({ lesson: 2 }), course: course(sections, 4) };
  };
  const stays = (before: ReturnType<typeof big>, after: ReturnType<typeof big>) => {
    expect(bytes(after)).toBeLessThan(380_000);
    expect(after.course.i).toBe(4);
    expect(after.set).toEqual(before.set); // the section he is on is whole
    expect(after.progress).toEqual(before.progress);
    after.course.sections.forEach((s, k) => {
      expect([s.title, s.status]).toEqual([before.course.sections[k].title, before.course.sections[k].status]);
      const res = (x: CourseSection) => (x.progress?.results ?? []).filter(Boolean).map((r) => r!.correct);
      expect(res(s), "how many were answered, and how").toEqual(res(before.course.sections[k]));
    });
  };
  it("a small lesson is left alone", () => {
    const d = big({ steps: "short" });
    expect(fitLesson(d)).toEqual(d);
  });
  it("the steps of finished sections go first; their questions stay", () => {
    const d = big({ steps: "é".repeat(20_000) }); // 2 bytes a letter
    expect(bytes(d)).toBeGreaterThan(380_000);
    const got = fitLesson(d);
    stays(d, got as any);
    got.course.sections.slice(0, 4).forEach((s, k) => expect(s.set!.items.map((i: any) => i.prompt)).toEqual(d.course.sections[k].set!.items.map((i: any) => i.prompt)));
  });
  it("still too big: their items go too", () => {
    const d = big({ prompt: "w".repeat(60_000), steps: "v".repeat(1_000) });
    const got = fitLesson(d);
    stays(d, got as any);
    expect(got.course.sections.slice(0, 4).some((s) => !(s.set?.items.length))).toBe(true);
  });
  it("an older Milo still opens what was trimmed: the set beside the course, at the same place", () => {
    const got = fitLesson(big({ prompt: "w".repeat(60_000) }));
    expect(got.set.items.length).toBeGreaterThan(0);
    expect(cleanProgress(got.progress, got.set.items.length, true)).toMatchObject({ i: 0, lesson: 2 });
  });
});
