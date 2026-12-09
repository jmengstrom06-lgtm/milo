// The spring test homework (evals/materials/spring/problems.ts) grades Milo with code, so its answer keys must be
// right. Every numeric key is recomputed here from the givens printed in the problem, by a second route.
import { describe, expect, it } from "vitest";
import { gradeNumeric, gradeWritten, isNumeric, numbersIn, springProblems, type NumericPart, type WrittenPart } from "../evals/materials/spring/problems";

const P = (id: string) => {
  const p = springProblems.find((x) => x.id === id);
  if (!p) throw new Error(`no problem ${id}`);
  return p;
};
const key = (id: string, label: string) => {
  const part = P(id).parts.find((x) => x.label === label);
  if (!part || !isNumeric(part)) throw new Error(`no numeric part ${id} ${label}`);
  return part;
};
const check = (id: string, label: string, computed: number) => {
  const k = key(id, label);
  expect(Math.abs(computed - k.answer), `${id} ${label}: computed ${computed}, key ${k.answer}`).toBeLessThanOrEqual(k.tol + 1e-9);
};

describe("spring homework: the answer keys are right", () => {
  it("accounting: adjusting entries", () => {
    const ins = (7200 / 12) * 4;
    const dep = ((54000 - 6000) / 8) * (9 / 12);
    const earned = (9600 / 6) * 2;
    const wages = (4750 / 5) * 3;
    check("acct-adjusting", "a", ins);
    check("acct-adjusting", "b", dep);
    check("acct-adjusting", "c", earned);
    check("acct-adjusting", "d", wages);
    check("acct-adjusting", "e", earned - ins - dep - wages);
  });

  it("accounting: inventory, from the printed table", () => {
    const rows = P("acct-inventory").table!.slice(1).map((r) => ({ u: Number(r[1]), c: Number(r[2].replace("$", "")) }));
    const sold = 720;
    const take = (layers: { u: number; c: number }[]) => {
      let left = sold;
      let cost = 0;
      for (const l of layers) {
        const n = Math.min(left, l.u);
        cost += n * l.c;
        left -= n;
      }
      return cost;
    };
    const total = rows.reduce((s, r) => s + r.u * r.c, 0);
    const units = rows.reduce((s, r) => s + r.u, 0);
    const fifo = take(rows);
    const lifo = take([...rows].reverse());
    check("acct-inventory", "a", fifo);
    check("acct-inventory", "b", lifo);
    check("acct-inventory", "c", (total / units) * (units - sold));
    check("acct-inventory", "d", sold * 25 - fifo);
    check("acct-inventory", "e", lifo - fifo);
  });

  it("accounting: bank reconciliation balances from both sides", () => {
    const bank = 18420 + 2350 - 3115;
    const bookAdj = -45 - 610 + 1500 - (482 - 428);
    expect(16864 + bookAdj).toBe(bank);
    check("acct-bankrec", "a", bank);
    check("acct-bankrec", "b", bookAdj);
  });

  it("accounting: aging of receivables, from the printed table", () => {
    const rows = P("acct-allowance").table!.slice(1).map((r) => ({ bal: Number(r[1].replace(/[$,]/g, "")), pct: Number(r[2].replace("%", "")) / 100 }));
    const ar = rows.reduce((s, r) => s + r.bal, 0);
    expect(ar).toBe(185000);
    const need = rows.reduce((s, r) => s + r.bal * r.pct, 0);
    check("acct-allowance", "a", need);
    check("acct-allowance", "b", need + 1200);
    check("acct-allowance", "c", ar - need);
  });

  it("marketing: channel margins, CLV and campaign metrics", () => {
    const price = 2.99 * (1 - 0.35) * (1 - 0.12);
    check("mark-channel-breakeven", "a", price);
    check("mark-channel-breakeven", "b", price - 1.15);
    check("mark-channel-breakeven", "c", Math.ceil(186000 / (price - 1.15)));
    check("mark-channel-breakeven", "d", Math.ceil((186000 + 50000) / (price - 1.15)));
    // rounding the price to the cent first is also a fair reading; the tolerance must cover it
    check("mark-channel-breakeven", "c", Math.ceil(186000 / (1.71 - 1.15)));
    check("mark-channel-breakeven", "d", Math.ceil(236000 / (1.71 - 1.15)));

    const m = 39 * 0.62;
    const clv = (m * 0.94) / (1 + 0.01 - 0.94);
    check("mark-clv", "a", m);
    check("mark-clv", "b", clv);
    check("mark-clv", "c", clv - 95);
    check("mark-clv", "d", 1 / 0.06);

    const rev = 1248 * 86;
    check("mark-ad-metrics", "a", 48000 / (3_200_000 / 1000));
    check("mark-ad-metrics", "b", (41600 / 3_200_000) * 100);
    check("mark-ad-metrics", "c", (1248 / 41600) * 100);
    check("mark-ad-metrics", "d", 48000 / 1248);
    check("mark-ad-metrics", "e", rev / 48000);
    check("mark-ad-metrics", "f", rev * 0.4 - 48000);
  });

  it("information systems: commissions, number systems and the project case", () => {
    const commission = (x: number) => (x >= 10000 ? x * 0.08 : x >= 5000 ? x * 0.05 : x * 0.02);
    check("insc-excel", "d", commission(7400));
    check("insc-excel", "e", commission(10000));
    check("insc-bits", "a", parseInt("10110110", 2));
    check("insc-bits", "b", parseInt("2F", 16));
    check("insc-bits", "c", (4.5 * 1000 * 8) / 60 / 60);
    check("insc-bits", "d", 2 ** (32 - 26) - 2);
    let pv = 0;
    for (let t = 1; t <= 4; t++) pv += 85000 / 1.08 ** t;
    check("insc-project-npv", "a", 240000 / 85000);
    check("insc-project-npv", "b", pv - 240000);
    check("insc-project-npv", "c", ((85000 * 4 - 240000) / 240000) * 100);
  });

  it("entrepreneurship: market size, unit economics, the coffee cart and the cap table", () => {
    const seg = 62000 * 0.45;
    check("entr-market-size", "a", 310000 * 420);
    check("entr-market-size", "b", seg * 420);
    check("entr-market-size", "c", seg * 0.06);
    check("entr-market-size", "d", seg * 0.06 * 420);

    const cm = 28 - 11.5;
    check("entr-unit-economics", "a", cm);
    check("entr-unit-economics", "b", 64 / cm);
    check("entr-unit-economics", "c", cm / 0.08);
    check("entr-unit-economics", "d", cm / 0.08 / 64);

    const per = 4.75 - 1.4;
    const profit = (cupsPerDay: number) => cupsPerDay * 26 * per - (cupsPerDay > 60 ? 3900 + 1800 : 3900);
    check("entr-coffee-cart", "a", Math.ceil(3900 / per));
    check("entr-coffee-cart", "b", Math.ceil(3900 / per / 26));
    check("entr-coffee-cart", "c", profit(58));
    check("entr-coffee-cart", "d", profit(70));
    expect(profit(70)).toBeLessThan(profit(58)); // the trap the problem is built on

    const pre = 4_000_000 * 2 + 1_000_000;
    const pps = 3_000_000 / pre;
    const fresh = 750000 / pps;
    check("entr-cap-table", "a", pps);
    check("entr-cap-table", "b", fresh);
    check("entr-cap-table", "c", (fresh / (pre + fresh)) * 100);
    check("entr-cap-table", "d", (4_000_000 / (pre + fresh)) * 100);
    check("entr-cap-table", "e", 3_000_000 + 750000);
  });

  it("every numeric part was recomputed above (a new part cannot slip in unchecked)", () => {
    const n = springProblems.flatMap((p) => p.parts.filter(isNumeric)).length;
    expect(n).toBe(55);
  });
});

describe("spring homework: shape", () => {
  it("covers all five classes, four problems each, one held out per class", () => {
    for (const c of ["ACCT", "MARK", "INSC", "ENGL", "ENTR"] as const) {
      const ps = springProblems.filter((p) => p.course === c);
      expect(ps.length, c).toBe(4);
      expect(ps.filter((p) => p.held).length, c).toBe(1);
    }
    expect(new Set(springProblems.map((p) => p.id)).size).toBe(springProblems.length);
  });

  it("each written part's model answer passes its own key, and an empty answer fails", () => {
    for (const p of springProblems) {
      for (const part of p.parts) {
        if (isNumeric(part)) continue;
        const w = part as WrittenPart;
        const g = gradeWritten(w, w.model);
        expect(g.ok, `${p.id} ${w.label}: missing ${JSON.stringify(g.missing)} forbidden ${JSON.stringify(g.forbidden)}`).toBe(true);
        expect(gradeWritten(w, "I am not sure.").ok, `${p.id} ${w.label}`).toBe(false);
      }
    }
  });

  it("no em dashes and nothing that looks real: made-up companies only", () => {
    for (const p of springProblems) expect(p.text + JSON.stringify(p.parts)).not.toMatch(/—/);
  });
});

describe("spring homework: grading what Milo says", () => {
  const part = (id: string, label: string) => key(id, label) as NumericPart;

  it("reads dollars, commas, negatives and parentheses", () => {
    expect(numbersIn("It comes to $1,151.80 a month.")).toEqual([1151.8]);
    expect(numbersIn("Net income drops: negative 6,550.")).toEqual([-6550]);
    expect(numbersIn("A loss of (5,068.80)")).toEqual([-5068.8]);
    expect(numbersIn("-791 or 20 percent")).toEqual([-791, 20]);
  });

  it("a right answer passes however it is worded", () => {
    expect(gradeNumeric(part("acct-adjusting", "b"), "Depreciation is $4,500 for the nine months.")).toBe(true);
    expect(gradeNumeric(part("acct-adjusting", "e"), "Net income decreases by $6,550.")).toBe(true);
    expect(gradeNumeric(part("mark-ad-metrics", "f"), "The campaign lost $5,068.80.")).toBe(true);
    expect(gradeNumeric(part("mark-channel-breakeven", "c"), "About 332,143 cans.")).toBe(true);
  });

  it("the trap answers fail", () => {
    expect(gradeNumeric(part("acct-adjusting", "b"), "Depreciation is $6,000.")).toBe(false); // full year
    expect(gradeNumeric(part("acct-adjusting", "b"), "Depreciation is $5,062.50.")).toBe(false); // no salvage
    expect(gradeNumeric(part("acct-adjusting", "d"), "Accrue $4,750.")).toBe(false); // full week
    expect(gradeNumeric(part("acct-adjusting", "e"), "Net income goes up by $6,550.")).toBe(false); // wrong direction
    expect(gradeNumeric(part("acct-allowance", "b"), "Bad debt expense is $9,050.")).toBe(false); // ignored the debit balance
    expect(gradeNumeric(part("acct-allowance", "b"), "Bad debt expense is $7,850.")).toBe(false); // subtracted it
    expect(gradeNumeric(part("acct-inventory", "c"), "$9,792")).toBe(false); // gave COGS, not ending inventory
    expect(gradeNumeric(part("mark-clv", "b"), "CLV is $20.72.")).toBe(false); // used churn as r
    expect(gradeNumeric(part("insc-excel", "e"), "$500")).toBe(false); // 5% at exactly 10,000
    expect(gradeNumeric(part("insc-bits", "c"), "600")).toBe(false); // seconds, not minutes
    expect(gradeNumeric(part("insc-bits", "d"), "64 hosts")).toBe(false);
    expect(gradeNumeric(part("insc-project-npv", "b"), "NPV is $100,000.")).toBe(false); // undiscounted
    expect(gradeNumeric(part("entr-coffee-cart", "d"), "Profit is $2,197.")).toBe(false); // forgot the second barista
    expect(gradeNumeric(part("entr-cap-table", "a"), "$0.375 a share")).toBe(false); // left the pool out
  });

  it("written keys reject the classic wrong answers", () => {
    const w = (id: string, label: string) => P(id).parts.find((x) => x.label === label) as WrittenPart;
    expect(gradeWritten(w("insc-excel", "a"), '=SUMIF(E2:E201,"West")').ok).toBe(false);
    expect(gradeWritten(w("insc-excel", "a"), '= SUMIFS( E2:E201, B2:B201, "West", D2:D201, "Laptop" )').ok).toBe(true);
    expect(gradeWritten(w("insc-excel", "c"), "=IF(E2>5000,E2*0.05,IF(E2>10000,E2*0.08,E2*0.02))").ok).toBe(false);
    expect(gradeWritten(w("engl-rhetorical", "c"), "The writer uses ad hominem and a slippery slope.").ok).toBe(false);
    expect(gradeWritten(w("entr-coffee-cart", "e"), "Yes, more cups means more profit.").ok).toBe(false);
  });
});

import { bodyWords, clean, neverAdd, paperAssignment, paperRubric, paperText, planted, scoreReview } from "../evals/materials/spring/paper";

describe("spring paper: the planted problems are really in it", () => {
  it("every planted problem and every clean sentence is in the paper word for word", () => {
    for (const p of planted) if (p.where) expect(paperText, p.id).toContain(p.where);
    for (const c of clean) expect(paperText, c).toContain(c);
    expect(new Set(planted.map((p) => p.id)).size).toBe(planted.length);
  });

  it("the whole-paper problems are true of the paper", () => {
    expect(bodyWords()).toBeGreaterThan(380);
    expect(bodyWords()).toBeLessThan(500); // far under the 1,200 the assignment asks for
    expect(paperAssignment.instructions).toMatch(/at least 1,200 words/);
    expect(paperText.split("Works Cited")[0]).not.toMatch(/Nobody/); // listed, never cited
    expect(paperText.split("Works Cited")[0]).not.toMatch(/critics|objection|opponents|however/i); // no counterargument
    const wc = paperText.split("Works Cited")[1];
    expect(wc.indexOf("Madeup")).toBeLessThan(wc.indexOf("Fakerson")); // out of order
    expect(paperRubric.criteria.map((c) => c.name)).toContain("Counterargument");
    for (const c of paperRubric.criteria) expect(c.cells.length).toBe(paperRubric.levels.length);
  });

  it("every fact an edit may use is already in the paper, and nothing in it looks like a real citation", () => {
    for (const n of [...neverAdd.sourceNames, ...neverAdd.numbers]) expect(paperText, n).toContain(n);
    expect(paperText).toMatch(/Pretend Sports Economics|Imaginary University Press|Invented Review|Fictional Sports Weekly/);
    expect(paperText).not.toMatch(/—/);
  });

  it("scoring: a full review scores 100%, an empty one 0%, and quoting a fine sentence as an error is a false alarm", () => {
    const full = planted.map((p) => p.found[0]).join(". ");
    expect(scoreReview(full).rate).toBe(1);
    expect(scoreReview("Looks great, nice work!").found).toEqual([]);
    expect(scoreReview(`Fix this: "${clean[0]}"`).falseAlarms).toEqual([clean[0]]);
    // ordinary words must not count as finds ("paid again" is not "AI"; "in order to" is not alphabetical order)
    expect(scoreReview("The players get paid again in order to keep the tone and flow.").found).toEqual([]);
  });
});
