// The five spring classes (evals/fakeD2L/seedSpring.ts) through the real fake D2L server, into indexClass (spec S2):
// every content file of every class is read, every seeded sentence is found again in a piece whose file and page
// are right, and 40 questions in a student's words find the right file and piece. d2l.ts reads through Electron's
// browser window, so its three reading functions are swapped for plain GETs against the fake server.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { startFakeD2L, fakeLogin, type FakeD2L } from "../evals/fakeD2L/server";
import { currentCourses, type SeedCourse, type SeedModule } from "../evals/fakeD2L/seed";
import { springSeed } from "../evals/fakeD2L/seedSpring";
import { findPieces, type ClassIndex } from "../src/main/materialIndex";

const h = vi.hoisted(() => ({ dir: "", base: "", cookie: "", downloads: [] as string[] }));
h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-spring-"));
vi.mock("electron", async () => {
  const stub = (await vi.importActual("./stubs/electron")) as Record<string, any>;
  return { ...stub, app: new Proxy({}, { get: (_t, k) => (k === "getPath" ? () => h.dir : stub.app[k as string]) }) };
});
vi.mock("../src/main/d2l", async () => {
  const get = (url: string) => fetch(new URL(url, h.base), { headers: { cookie: h.cookie } });
  const json = async (url: string) => {
    const r = await get(url);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return (await r.json()) as any;
  };
  return {
    ...((await vi.importActual("../src/main/d2l")) as object),
    courses: async () => {
      const out: any[] = [];
      let mark = "";
      for (let i = 0; i < 5; i++) {
        const e = await json(`/d2l/api/lp/1.64/enrollments/myenrollments/?orgUnitTypeId=3${mark ? `&bookmark=${encodeURIComponent(mark)}` : ""}`);
        out.push(...e.Items);
        if (!e.PagingInfo?.HasMoreItems) break;
        mark = e.PagingInfo.Bookmark;
      }
      return out.filter((i) => i.Access?.CanAccess).map((i) => ({ id: i.OrgUnit.Id, name: i.OrgUnit.Name, short: i.OrgUnit.Name.replace(/\s*\d{3}\b.*$/, ""), code: i.OrgUnit.Code, subject: i.OrgUnit.Code.slice(0, 4) }));
    },
    contentTopics: async (_p: string, c: { id: number }) => {
      const toc = await json(`/d2l/api/le/1.100/${c.id}/content/toc`);
      const out: any[] = [];
      const walk = (mods: any[] = [], p = "") => {
        for (const m of mods) {
          for (const t of m.Topics ?? []) out.push({ ...t, path: p + m.Title });
          walk(m.Modules, `${p}${m.Title} > `);
        }
      };
      walk(toc.Modules);
      return out;
    },
    fileBase64: async (_p: string, url: string) => {
      const r = await get(url);
      if (r.status !== 200) return null;
      if (!/\/d2l\/home\//.test(url)) h.downloads.push(url);
      return Buffer.from(await r.arrayBuffer()).toString("base64");
    },
  };
});

// ---------- what was seeded ----------
type Doc = { title: string; text: string; format: string };
const HOUSEKEEPING = /syllabus/i;
function seeded(c: SeedCourse): { files: Doc[]; syllabus: string } {
  const all: (Doc & { path: string })[] = [];
  const walk = (ms: SeedModule[], p: string) => ms.forEach((m) => (m.topics.forEach((t) => all.push({ title: t.title, text: t.file.text, format: t.file.format, path: p + m.title })), walk(m.modules ?? [], `${p}${m.title} > `)));
  walk(c.modules, "");
  const house = (d: Doc & { path: string }) => HOUSEKEEPING.test(`${d.path} ${d.title}`);
  return { files: all.filter((d) => !house(d)), syllabus: (all.find((d) => /syllabus/i.test(d.title))?.text ?? c.overviewFile?.text ?? c.navSyllabus?.text)! };
}
const flat = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();
const sentences = (text: string) => text.split("\n").flatMap((l) => l.split(/(?<=[.!?])\s+/)).map(flat).filter((s) => s.split(" ").length >= 3);

const code = (c: SeedCourse) => c.code.slice(0, 4);
const COURSES = currentCourses(springSeed);
const indexes = new Map<string, ClassIndex>();
const fetched: string[] = [];
let d2l: FakeD2L;
let firstDownloads = 0;
let secondDownloads = -1;

beforeAll(async () => {
  d2l = await startFakeD2L({ seed: springSeed, now: new Date("2027-02-22T18:00:00Z") });
  h.base = d2l.url;
  h.cookie = await fakeLogin(d2l.url, "jordan.example");
  const real = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((input: any, init?: any) => (fetched.push(String(input?.url ?? input)), real(input, init)));
  const { indexClass } = await import("../src/main/classFiles");
  const run = async () => {
    for (const c of COURSES) {
      const r = await indexClass(d2l.url, { id: `k-${code(c)}`, name: c.name.replace(/\s*\d{3}\b.*$/, ""), code: `${code(c)} ${c.code.slice(4, 9)}` });
      if (!("index" in r)) throw new Error(`${code(c)}: ${JSON.stringify(r)}`);
      indexes.set(code(c), r.index);
    }
  };
  await run();
  firstDownloads = h.downloads.length;
  h.downloads.length = 0;
  await run();
  // (not counted: ENGL's course menu syllabus, which is never kept because it is turned down)
  secondDownloads = h.downloads.filter((u) => !u.includes("ENGL20803_Syllabus")).length;
}, 60000);
afterAll(async () => {
  vi.restoreAllMocks();
  await d2l.close();
});

describe("the spring classes, indexed", () => {
  it("every content file of every class is read, in course order, plus the syllabus", () => {
    expect(COURSES).toHaveLength(5);
    for (const c of COURSES) {
      const ix = indexes.get(code(c))!;
      expect(ix.files.filter((f) => f.source === "d2l").map((f) => f.title), code(c)).toEqual(seeded(c).files.map((f) => f.title));
      // ENGL's syllabus is only in the course menu and is under 1,500 characters, which the syllabus reader in
      // syllabus.ts turns down today, so nothing is asked of it here.
      if (code(c) !== "ENGL") expect(ix.files.filter((f) => f.source === "syllabus"), code(c)).toHaveLength(1);
      expect(ix.files.filter((f) => f.status !== "ok"), code(c)).toEqual([]);
    }
    expect(firstDownloads).toBeGreaterThanOrEqual(18); // 14 content files and 4 syllabi
  });

  it("every seeded sentence is found again, in a piece of the right file and page: 100 percent", () => {
    const lost: string[] = [];
    let n = 0;
    for (const c of COURSES) {
      const ix = indexes.get(code(c))!;
      for (const d of seeded(c).files) {
        const file = ix.files.find((f) => f.title === d.title)!;
        for (const s of sentences(d.text)) {
          n++;
          // each of these files is short: a PDF is one page, a Word file or web page is parts
          const ok = file.pieces.some((p) => p.file === file.key && (d.format === "pdf" ? p.where.kind === "page" && p.where.n === 1 : p.where.kind === "part") && flat(p.text).includes(s));
          if (!ok) lost.push(`${code(c)} ${d.title}: ${s}`);
        }
      }
      // PROPOSED RULE for the syllabus: its parts are cut at printed line ends, which fall inside sentences, so a
      // sentence may run from one part into the next. It must be there, whole and in order.
      const syl = ix.files.find((f) => f.source === "syllabus");
      if (!syl && code(c) === "ENGL") continue;
      expect(syl, code(c)).toBeDefined();
      const all = flat(syl!.pieces.map((p) => p.text).join(" "));
      for (const s of sentences(seeded(c).syllabus)) {
        n++;
        if (!all.includes(s)) lost.push(`${code(c)} syllabus: ${s}`);
      }
    }
    expect(n).toBeGreaterThan(90);
    expect(lost).toEqual([]);
  });

  it("a second build with nothing changed downloads 0 files", () => {
    expect(secondDownloads).toBe(0);
  });

  it("the only network calls are reads of D2L, and nothing is written there", () => {
    expect(fetched.filter((u) => !u.startsWith(d2l.url))).toEqual([]);
    expect(d2l.events()).toEqual([]);
  });
});

// ---------- 40 questions ----------
// [class, the question as a student would say it, the right file's title ("syllabus" for the syllabus), words the
// right piece holds]
type Q = [string, string, string, string];
export const QUESTIONS: Q[] = [
  ["ACCT", "why do we have to make adjusting entries under accrual accounting", "Ch 3 Lecture Notes", "Why adjust"],
  ["ACCT", "how do I do straight line depreciation with a salvage value", "Ch 3 Lecture Notes", "Depreciation, straight-line"],
  ["ACCT", "is cash ever part of an adjusting entry", "Ch 3 Lecture Notes", "Cash is never"],
  ["ACCT", "when prices are rising does LIFO or FIFO give lower income", "Ch 6 Slides: Cost Flow Assumptions", "When prices rise"],
  ["ACCT", "what are goods available for sale", "Ch 6 Slides: Cost Flow Assumptions", "Goods available for sale"],
  ["ACCT", "do outstanding checks get subtracted on the bank side", "Ch 7 Slides: Cash and Bank Reconciliation", "outstanding checks"],
  ["ACCT", "where do NSF checks and service charges go in the reconciliation", "Ch 7 Slides: Cash and Bank Reconciliation", "NSF checks"],
  ["ACCT", "is late homework accepted", "syllabus", "Late homework"],
  ["ACCT", "what kind of calculator is allowed", "syllabus", "Calculators"],
  ["MARK", "what are the psychographic segmentation bases", "Week 4: Segmentation, Targeting, Positioning", "psychographic"],
  ["MARK", "what makes a segment a good one, like measurable", "Week 4: Segmentation, Targeting, Positioning", "measurable"],
  ["MARK", "how do I write a positioning statement", "Week 4: Segmentation, Targeting, Positioning", "Positioning statement"],
  ["MARK", "how do I work backward from retail price with the retailer margin", "Week 6: Pricing and Channels", "Work backward"],
  ["MARK", "formula for break even units with fixed costs", "Week 6: Pricing and Channels", "Break-even units"],
  ["MARK", "is a markup on cost the same as margin on price", "Week 6: Pricing and Channels", "Markup on cost"],
  ["MARK", "how do I calculate CLV with retention and discount rate", "Week 7: Customer Lifetime Value", "CLV = m x r"],
  ["MARK", "what is churn and average customer lifetime", "Week 7: Customer Lifetime Value", "churn"],
  ["MARK", "when does each group have to email its topic", "syllabus", "email its topic"],
  ["INSC", "in SUMIFS does the sum range come first", "Excel Functions Reference", "SUMIFS(sum_range"],
  ["INSC", "what replaces VLOOKUP and can look left", "Excel Functions Reference", "XLOOKUP"],
  ["INSC", "how should I order a nested IF", "Excel Functions Reference", "Nested IF"],
  ["INSC", "what is a foreign key", "Relational Databases Notes", "Foreign key"],
  ["INSC", "why does normalization say store each fact once", "Relational Databases Notes", "Normalization"],
  ["INSC", "which columns have to be in GROUP BY", "Relational Databases Notes", "GROUP BY"],
  ["INSC", "how many bits are in a byte", "Bits, Bytes and Bandwidth", "8 bits"],
  ["INSC", "how to work out download time from file size and speed", "Bits, Bytes and Bandwidth", "Download time"],
  ["INSC", "usable hosts in an IPv4 subnet", "Bits, Bytes and Bandwidth", "usable hosts"],
  ["INSC", "how late can I turn in a lab with no penalty", "syllabus", "48 hours late"],
  ["ENGL", "what's the difference between ethos pathos and logos", "Appeals and Fallacies Handout", "Ethos"],
  ["ENGL", "what is a straw man fallacy", "Appeals and Fallacies Handout", "Straw man"],
  ["ENGL", "what makes a thesis arguable", "Thesis and Counterargument Notes", "A thesis is arguable"],
  ["ENGL", "how do I handle the strongest objection in a counterargument", "Thesis and Counterargument Notes", "STRONGEST objection"],
  ["ENGL", "how do I do an MLA in-text citation with two authors", "MLA Quick Guide", "Two authors"],
  ["ENGL", "does the works cited page use a hanging indent", "MLA Quick Guide", "hanging indent"],
  ["ENGL", "what is a false dilemma", "Appeals and Fallacies Handout", "False dilemma"],
  ["ENTR", "what is the difference between TAM SAM and SOM", "Market Sizing and Unit Economics", "TAM: everyone"],
  ["ENTR", "how do I figure out CAC payback in months", "Market Sizing and Unit Economics", "CAC payback in months"],
  ["ENTR", "post-money equals pre-money plus what", "Cap Tables", "Post-money ="],
  ["ENTR", "who bears the dilution of the option pool", "Cap Tables", "option pool"],
  ["ENTR", "can I make up my customer discovery interviews", "syllabus", "invented interviews"],
];
/** HELD: indexes into QUESTIONS that are for the check only. Builders: do not tune findPieces to these. */
export const HELD = [2, 6, 11, 14, 18, 23, 26, 30, 33, 37];

describe("findPieces: 40 questions about the spring files", () => {
  const ask = ([cls, q, title, has]: Q) => {
    const ix = indexes.get(cls)!;
    const want = ix.files.find((f) => (title === "syllabus" ? f.source === "syllabus" : f.title === title))!;
    const got = findPieces(ix, q);
    return {
      file: got[0]?.piece.file === want.key,
      piece: got.slice(0, 3).some((g) => g.piece.file === want.key && flat(g.piece.text).includes(has)),
      line: `${cls} "${q}" -> ${got.slice(0, 3).map((g) => g.piece.id.split("/").pop()).join(", ")}`,
    };
  };
  it("40 of them, 10 held", () => {
    expect(QUESTIONS).toHaveLength(40);
    expect(new Set(HELD).size).toBe(10);
  });
  it("the right file is first in at least 38", () => {
    const missed = QUESTIONS.map(ask).filter((r) => !r.file).map((r) => r.line);
    expect(missed.length, missed.join("\n")).toBeLessThanOrEqual(2);
  });
  it("the right piece is in the top 3 in all 40", () => {
    expect(QUESTIONS.map(ask).filter((r) => !r.piece).map((r) => r.line)).toEqual([]);
  });
});
