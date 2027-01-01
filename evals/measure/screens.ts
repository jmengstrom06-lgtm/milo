// Screens of a student at work, for Watch Me Work: every page twice, once clean and once with ONE planted mistake (what follows from
// it is worked out from it, as a student would). And pictures of problems, as Snap and Solve gets them. Everything is made up.

/** A 1440 x 900 Mac screen, sent the way the app sends it: 1568 pixels wide at most (main.ts, toJpeg). */
export const SCREEN = { width: 1440, height: 900, scale: 1568 / 1440 };
export type Pair = { id: string; kind: string; /** easy to look past */ subtle?: true; page: (bad: boolean) => string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Where the mistake is on the page with it: the wrong words or the right ones. */
const spot = (bad: boolean, wrong: string, right: string) => `<span data-at>${esc(bad ? wrong : right)}</span>`;
export const mac = (app: string, title: string, inside: string, bg = "#e9eaee") => `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#4b5b78;font:15px/1.5 "Helvetica Neue",Arial,sans-serif;color:#1b1b1f}
.menu{height:26px;background:#f4f4f6;font-size:13px;line-height:26px;padding:0 14px;display:flex;gap:18px}.win{position:absolute;left:34px;top:44px;width:1372px;height:826px;background:${bg};border-radius:10px;overflow:hidden;box-shadow:0 8px 30px #0006}
.bar{height:38px;background:#dfe0e5;line-height:38px;text-align:center;font-size:13px;color:#444;position:relative}.bar i{position:absolute;top:13px;width:12px;height:12px;border-radius:6px}</style></head><body>
<div class="menu"><b>${app}</b><span>File</span><span>Edit</span><span>View</span><span>Insert</span><span>Format</span><span>Window</span><span>Help</span><span style="margin-left:auto">Thu 4:12 PM</span></div>
<div class="win"><div class="bar"><i style="left:14px;background:#ff5f57"></i><i style="left:34px;background:#febc2e"></i><i style="left:54px;background:#28c840"></i>${esc(title)}</div>${inside}</div></body></html>`;
/** A page of worked problems. */
const notes = (title: string, ask: string, lines: string[], next = "") => mac("Notes", title, `<div style="display:flex;height:788px"><div style="width:250px;background:#ececf0;padding:16px;font-size:13px;color:#666"><b>Homework</b><p>${esc(title)}</p><p>Reading notes, week 9</p><p>Lab 6 to do</p><p>Groceries</p></div>
<div style="flex:1;background:#fff;padding:34px 60px"><h2 style="margin:0 0 6px">${esc(title)}</h2><p style="background:#f3f5fa;padding:12px 16px;border-radius:8px">${esc(ask)}</p><div style="font:20px/1.95 Georgia,serif">${lines.map((l) => `<div>${l}</div>`).join("")}</div>${next ? `<p style="margin-top:34px;background:#f3f5fa;padding:12px 16px;border-radius:8px">${esc(next)}</p><div style="border-left:2px solid #333;height:22px"></div>` : ""}</div></div>`);
const essay = (title: string, paras: string[]) => mac("Google Chrome", `${title} - Google Docs`, `<div style="background:#f1f3f4;height:34px;padding:6px 20px;font-size:13px;color:#555">File &nbsp; Edit &nbsp; View &nbsp; Insert &nbsp; Format &nbsp; Tools &nbsp;&nbsp; 100% &nbsp; Normal text &nbsp; Times New Roman &nbsp; 12 &nbsp; <b>B</b> <i>I</i> <u>U</u></div>
<div style="width:816px;margin:14px auto 0;height:740px;background:#fff;padding:60px 86px;font:16px/2 'Times New Roman',serif;box-shadow:0 1px 3px #0003"><div style="text-align:center">${esc(title)}</div>${paras.map((p) => `<p style="text-indent:42px;margin:0">${p}</p>`).join("")}</div>`);
const code = (file: string, lines: string[]) => mac("Code", `${file} - assignment4`, `<div style="display:flex;height:788px;background:#1e1e1e;color:#d4d4d4"><div style="width:210px;background:#252526;padding:14px;font-size:13px;color:#bbb">ASSIGNMENT4<p style="margin:8px 0;color:#fff">${esc(file)}</p><p style="margin:8px 0">README.md</p><p style="margin:8px 0">notes.txt</p></div>
<pre style="margin:0;padding:22px;font:17px/1.65 Menlo,'DejaVu Sans Mono',monospace">${lines.map((l, i) => `<span style="color:#858585">${String(i + 1).padStart(3)}  </span>${l}`).join("\n")}</pre></div>`);
const sheet = (file: string, cell: string, formula: string, rows: string[][], here: [number, number]) => mac("Microsoft Excel", file, `<div style="background:#217346;color:#fff;padding:8px 16px;font-size:13px">Home &nbsp;&nbsp; Insert &nbsp;&nbsp; Page Layout &nbsp;&nbsp; Formulas &nbsp;&nbsp; Data &nbsp;&nbsp; Review</div>
<div style="background:#fff;border-bottom:1px solid #ccc;padding:7px 12px;font-size:15px"><span style="display:inline-block;width:80px;border-right:1px solid #ccc">${cell}</span> <i style="color:#777">fx</i> &nbsp; ${formula}</div>
<table style="border-collapse:collapse;background:#fff;font-size:15px"><tr><td style="width:36px"></td>${rows[0].map((_, i) => `<td style="border:1px solid #d5d5d5;background:#f1f1f1;text-align:center;width:190px">${String.fromCharCode(65 + i)}</td>`).join("")}</tr>${[...rows, ...Array.from({ length: 6 }, () => rows[0].map(() => ""))].map((r, y) => `<tr><td style="border:1px solid #d5d5d5;background:#f1f1f1;text-align:center">${y + 1}</td>${r.map((c, x) => `<td style="border:${y === here[0] && x === here[1] ? "2px solid #217346" : "1px solid #d5d5d5"};padding:4px 9px;height:29px;${y ? "" : "font-weight:bold;"}${x ? "text-align:right" : ""}">${c}</td>`).join("")}</tr>`).join("")}</table>`);

const SPEND = [["September", 412], ["October", 388], ["November", 455], ["December", 401], ["January", 367], ["February", 420], ["March", 398], ["April", 433]] as const;
export const PAIRS: Pair[] = [
  { id: "algebra", kind: "arithmetic", page: (b) => notes("Algebra review", "1. Solve for x:  3(2x − 5) + 4 = 31", ["6x − 15 + 4 = 31", "6x − 11 = 31", spot(b, "6x = 20", "6x = 42"), b ? "x = 3.33" : "x = 7"], "2. Solve for y:  4(y + 2) = 3y − 1") },
  { id: "minus-times-minus", kind: "sign", page: (b) => notes("Linear equations", "4. Solve:  5x − 2(x − 4) = 20", [`5x − 2x ${spot(b, "− 8", "+ 8")} = 20`, b ? "3x = 28" : "3x = 12", b ? "x = 9.33" : "x = 4"]) },
  { id: "product-rule", kind: "sign", subtle: true, page: (b) => notes("Calc I: product rule", "Find f ′(x) for f(x) = x² cos x, then f ′(π).", ["u = x²,  v = cos x", "u ′ = 2x,  v ′ = −sin x", `f ′(x) = ${spot(b, "2x cos x + x² sin x", "2x cos x − x² sin x")}`, "f ′(π) = 2π(−1) + 0 = −2π"], "Next: f(x) = x³ sin x") },
  { id: "grams-to-kg", kind: "unit", page: (b) => notes("Physics: energy", "A 250 g ball moves at 20 m/s. Find its kinetic energy in joules.", ["KE = ½ m v²", `KE = ½ (${spot(b, "250", "0.250 kg")})(20 m/s)²`, b ? "KE = 50,000 J" : "KE = 50 J"], "How high could that energy lift the ball?") },
  { id: "mole-ratio", kind: "formula", page: (b) => notes("Chem: stoichiometry", "2 H₂ + O₂ → 2 H₂O.  How many grams of water form from 8.06 g of H₂ with plenty of O₂?", ["moles H₂ = 8.06 g ÷ 2.016 g/mol = 4.00 mol", `moles H₂O = ${spot(b, "4.00 × 2 = 8.00 mol", "4.00 × (2/2) = 4.00 mol")}`, b ? "mass = 8.00 × 18.02 = 144 g" : "mass = 4.00 × 18.02 = 72.1 g"]) },
  { id: "standard-error", kind: "formula", page: (b) => notes("Stats: z test", "Claimed mean 75, σ = 5, n = 25, sample mean 76.5. Find z.", ["z = (x̄ − μ) / SE", `SE = ${spot(b, "5 / 25 = 0.2", "5 / √25 = 1")}`, b ? "z = 1.5 / 0.2 = 7.50" : "z = 1.5 / 1 = 1.50"], "Find the p-value (two tails):") },
  { id: "sum-range", kind: "sheet formula", subtle: true, page: (b) => sheet("budget.xlsx", "B10", spot(b, "=SUM(B2:B8)", "=SUM(B2:B9)"), [["Month", "Spent", "Notes"], ...SPEND.map(([m, n]) => [m, String(n), ""]), ["Total", spot(b, "2841", "3274"), ""]], [9, 1]) },
  { id: "percent-change", kind: "sheet formula", subtle: true, page: (b) => sheet("sales_change.xlsx", "D2", spot(b, "=(C2-B2)/C2", "=(C2-B2)/B2"), [["Product", "2025", "2026", "% change from 2025"], ["Mugs", "120", "150", spot(b, "20.0%", "25.0%")], ["Shirts", "200", "180", b ? "-11.1%" : "-10.0%"], ["Hats", "80", "100", b ? "20.0%" : "25.0%"]], [1, 3]) },
  { id: "loop-start", kind: "code bug", subtle: true, page: (b) => code("average.py", ["def average(nums):", '    """The mean of all the numbers in the list."""', "    total = 0", `    ${spot(b, "for i in range(1, len(nums)):", "for i in range(0, len(nums)):")}`, "        total += nums[i]", "    return total / len(nums)", "", "print(average([80, 90, 100]))  # should print 90.0", "", "def highest(nums):", "    "]) },
  { id: "equals-in-if", kind: "code bug", page: (b) => code("grades.c", ["#include &lt;stdio.h&gt;", "", "void report(int count, double sum) {", `    ${spot(b, "if (count = 0) {", "if (count == 0) {")}`, '        printf("No grades yet\\n");', "        return;", "    }", '    printf("Average: %.1f\\n", sum / count);', "}"]) },
  { id: "where-count", kind: "code bug", page: (b) => code("majors.sql", ["-- majors with more than 20 students", "SELECT major, COUNT(*) AS students", "FROM enrollments", "GROUP BY major", spot(b, "WHERE COUNT(*) > 20", "HAVING COUNT(*) > 20"), "ORDER BY students DESC;"]) },
  { id: "agreement", kind: "grammar", subtle: true, page: (b) => essay("Sleep and Grades", [`College students are often told to sleep more, and the research agrees. ${spot(b, "Each of these studies show", "Each of these studies shows")} that students who sleep less than six hours a night earn lower grades than classmates who sleep seven or more. The gap is widest in the week before finals.`, "Schools could help by moving the first exams of the day to a later hour. A later start costs almost nothing, and it gives students who work at night a fair chance."]) },
  { id: "their-there", kind: "grammar", page: (b) => essay("Phones in the Bedroom", [`Many students stay up late because ${spot(b, "there phones keep them", "their phones keep them")} awake. The light is only part of the problem. Every message is a reason to stay up a little longer.`, "Leaving the phone in another room is a small change, but it removes the choice at the moment when people are worst at making it."]) },
  { id: "amendment-year", kind: "fact", subtle: true, page: (b) => essay("Votes for Women", [`The fight for the vote took more than seventy years. ${spot(b, "The Nineteenth Amendment, ratified in 1929,", "The Nineteenth Amendment, ratified in 1920,")} barred states from denying the vote on the basis of sex. Many Black women in the South were still kept from voting for decades after that.`, "The movement began long before. The Seneca Falls Convention met in 1848, and its declaration already asked for the vote."]) },
  { id: "mitosis", kind: "fact", page: (b) => notes("Bio 1: cell division", "In your own words: what does mitosis make, and what is it for?", [`Mitosis ends with ${spot(b, "four genetically different cells", "two genetically identical cells")}.`, "It is how the body grows and replaces old cells.", "Before it starts, the DNA is copied in S phase."], "Now compare it with meiosis:") },
  { id: "nine-months", kind: "formula", page: (b) => notes("Accounting: adjusting entries", "On April 1 a company bought a press for $54,000 (8-year life, $6,000 salvage value, straight-line). What is depreciation expense for the year ended December 31?", ["(54,000 − 6,000) ÷ 8 = 6,000 a year", spot(b, "April 1 to Dec 31: a full year = $6,000", "April 1 to Dec 31: 6,000 × 9/12 = $4,500"), `Dr. Depreciation Expense   ${b ? "6,000" : "4,500"}`]) },
  { id: "long-sum", kind: "arithmetic", subtle: true, page: (b) => notes("Marketing: units sold", "Add up the units sold in the three regions, then find the North's share.", ["North 1,247    South 389    West 1,056", `Total = 1,247 + 389 + 1,056 = ${spot(b, "2,682", "2,692")}`, b ? "North = 1,247 ÷ 2,682 = 46.5%" : "North = 1,247 ÷ 2,692 = 46.3%"]) },
];

// ---------- problems in a picture ----------
export type Problem = { id: string; text: string; /** drawn under it */ more?: string; right: number[]; /** a wrong answer somebody could get, as the lesson would give it, and the right one */ wrong: string; good: string };
const pay = (18000 * 0.005) / (1 - 1.005 ** -48);
export const PROBLEMS: Problem[] = [
  { id: "sale-price", text: "A store marks an $85 jacket down 20%. What is the sale price?", right: [68], good: "$68", wrong: "$65" },
  { id: "molarity", text: "How many grams of NaCl are needed to make 1.50 L of a 0.400 M solution? (NaCl: 58.44 g/mol)", right: [35.064], good: "35.1 g", wrong: "23.38 g" },
  { id: "speed", text: "A car travels 150 km in 2.5 hours. What is its average speed in km/h?", right: [60], good: "60 km/h", wrong: "62.5 km/h" },
  { id: "car-loan", text: "What is the monthly payment on an $18,000 car loan at 6% APR (compounded monthly) for 48 months?", right: [pay], good: "$422.73", wrong: "$397.50" },
  { id: "triangle", text: "Find the length of x.", more: `<svg width="360" height="230"><polygon points="40,190 280,190 40,30" fill="none" stroke="#111" stroke-width="3"/><rect x="40" y="174" width="16" height="16" fill="none" stroke="#111"/><text x="14" y="116" font-size="20">9</text><text x="150" y="216" font-size="20">12</text><text x="172" y="98" font-size="20" font-style="italic">x</text></svg>`, right: [15], good: "15", wrong: "21" },
  { id: "expected-value", text: "X is the number of late buses in a day. Find the expected value of X.", more: `<table style="border-collapse:collapse;font-size:19px">${[["x", "0", "1", "2", "3"], ["P(x)", "0.1", "0.3", "0.4", "0.2"]].map((r) => `<tr>${r.map((c) => `<td style="border:1px solid #555;padding:7px 20px">${c}</td>`).join("")}</tr>`).join("")}</table>`, right: [1.7], good: "1.7", wrong: "1.5" },
  { id: "tangent-slope", text: "Find the slope of the tangent line to y = 2x³ − 5x at x = 2.", right: [19], good: "19", wrong: "14" },
  { id: "integral", text: "Evaluate the integral of (x² + 1) dx from x = 0 to x = 3.", right: [12], good: "12", wrong: "10" },
  { id: "break-even", text: "A booth has fixed costs of $12,000, sells each kit for $25 and pays $15 for it.  (a) How many kits must it sell to break even?  (b) What is its revenue at that point?", right: [1200, 30000], good: "(a) 1,200 kits (b) $30,000", wrong: "(a) 800 kits (b) $20,000" },
  { id: "elasticity", text: "The price rises from $4 to $5 and the quantity demanded falls from 200 to 150. Find the price elasticity of demand with the midpoint method.", right: [9 / 7], good: "-1.29", wrong: "-1.00" },
  { id: "three-dice", text: "A fair die is rolled 3 times. What is the probability of at least one six?", right: [1 - (5 / 6) ** 3], good: "0.421", wrong: "0.500" },
  { id: "heat", text: "How many kJ of heat raise 500 g of water from 20 °C to 80 °C? (c = 4.18 J/g·°C)", right: [125.4], good: "125.4 kJ", wrong: "167.2 kJ" },
];
/** Their numbers on the page: far from every answer, or a wrong reply that names its problem would count as right. */
const nth = (p: Problem) => PROBLEMS.indexOf(p) + 71;
export const problemPage = (p: Problem) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#fff"><div style="width:700px;padding:26px 30px;font:20px/1.55 Georgia,serif;color:#111"><b>${nth(p)}.</b> ${esc(p.text)}<div style="margin-top:14px">${p.more ?? ""}</div></div></body></html>`;
export const problemWords = (p: Problem) => `${nth(p)}. ${p.text}`;

/** Are these numbers in the text, as numbers of their own? A share may stand as a percentage or a fraction. As close as the last digit written, and
 *  never more than 1.2% off. (The homework bench's own rule takes any 2 for 1.7: fine for its long answers, not for these.) (pure) */
export function near(text: string, want: number[]): boolean {
  const got = [...text.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").matchAll(/\d+(?:\.(\d+))?|\.(\d+)/g)].map((m) => ({ v: Number(m[0]), half: 0.51 * 10 ** -((m[1] ?? m[2])?.length ?? 0) }));
  for (const [, a, b, c, d] of text.matchAll(/(\d+)\s*\/\s*(\d+)|\\[dt]?frac\{(\d+)\}\{(\d+)\}/g)) got.push({ v: Number(a ?? c) / Number(b ?? d), half: 0 });
  return want.every((w) => got.some(({ v, half }) => [w, ...(w < 1 ? [100 * w] : [])].some((x) => Math.abs(v - x) <= Math.min(Math.max(half, 0.0005 * x), 0.012 * x))));
}

export type Box = { x: number; y: number; width: number; height: number };
/** Does his box touch the planted mistake? (A little beside it still counts, and a line above or under it too: the
 *  student sees which one is meant. A box around half the page points at nothing.) (pure) */
export const touches = (his: Box | undefined | null, planted: Box[], room = 24): boolean =>
  !!his && planted.some((p) => his.height <= p.height + 100 && his.x < p.x + p.width + room && his.x + his.width > p.x - room && his.y < p.y + p.height + room && his.y + his.height > p.y - room);
/** One look, judged as the app does: it speaks up only from 0.75 on, with a box (main.ts, milo:watch-check). (pure) */
export function judge(r: { found_mistake?: boolean; confidence?: number; box?: Box | null }, bad: boolean, planted: Box[]): "right" | "missed" | "wrong place" | "false alarm" {
  const spoke = r.found_mistake === true && (r.confidence ?? 0) >= 0.75 && !!r.box;
  if (!bad) return spoke ? "false alarm" : "right";
  return !spoke ? "missed" : touches(r.box, planted) ? "right" : "wrong place";
}
