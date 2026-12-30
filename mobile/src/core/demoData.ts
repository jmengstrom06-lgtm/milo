// The made-up student of demo.ts: Maya, her classes, and what is in her account.
import type { Deck, Doc } from "../../../src/main/docShape";
import { calc } from "../../../src/main/sheetMath";
import type { Chat, Due, FileRow, Klass, LibItem, Msg, Note, StudyItem, WorkItem } from "./api";

export const now = Date.now(), MIN = 60e3, HOUR = 3600e3, DAY = 86400e3;
let n = 0;
export const id = (p: string) => `${p}${(++n).toString(36)}${Date.now().toString(36)}`;
const at = (days: number, h = 23, m = 59) => { const d = new Date(now + days * DAY); d.setHours(h, m, 0, 0); return d.toISOString(); };
/** a small sunset, as a photo */
export const PHOTO = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGUlEQVR42mP4z8DwHx9mGBkKGBgY/uPDDAwMAI0FL9EtmTbWAAAAAElFTkSuQmCC";
export const KLASSES: Klass[] = [
  { id: "k1", name: "Microeconomics", code: "ECON 10223", subject: "business", color: "#fbbf24" },
  { id: "k2", name: "US History", code: "HIST 10603", subject: "history", color: "#f472b6" },
  { id: "k3", name: "Elementary Statistics", code: "MATH 10043", subject: "stats", color: "#38bdf8" },
  { id: "k4", name: "English Composition II", code: "ENGL 20803", subject: "english", color: "#a78bfa" },
  { id: "k5", name: "Biology", code: "BIOL 10504", subject: "science", color: "#34d399" },
];
const msg = (role: Msg["role"], text: string, ago: number, made?: Msg["made"]): Msg => ({ id: id("x"), role, text, at: now - ago, ...(made ? { made } : {}) });
const F1 = "00000000-0000-4000-8000-000000000001", F2 = "00000000-0000-4000-8000-000000000002", F3 = "00000000-0000-4000-8000-000000000003";
export const CHATS: Chat[] = [
  {
    id: "c1", title: "Price elasticity of demand", classId: "k1", at: now - 2 * HOUR,
    messages: [
      msg("user", "The price of coffee goes from $4 to $5 and sales drop from 200 to 150. What's the elasticity?", 2 * HOUR + 2 * MIN),
      msg("milo", "Use the midpoint formula, so it doesn't matter which way you go:\n\n$$E_d = \\frac{(Q_2 - Q_1) / \\bar{Q}}{(P_2 - P_1) / \\bar{P}}$$\n\n1. Quantity: $\\frac{150 - 200}{175} = -0.286$\n2. Price: $\\frac{5 - 4}{4.5} = 0.222$\n3. Divide: $E_d = \\frac{-0.286}{0.222} \\approx -1.29$\n\n**It's elastic** (more than 1 without the minus sign). A price rise lowers what the shop takes in: $800 before, $750 after.\n\n| | Before | After | Change | Percent (midpoint) | What it means |\n| --- | --- | --- | --- | --- | --- |\n| Price | $4 | $5 | +$1 | 22.2% | Up a little |\n| Sold | 200 | 150 | -50 | -28.6% | Down more |\n| Revenue | $800 | $750 | -$50 | -6.5% | The shop loses |", 2 * HOUR),
      msg("user", "Can you show the calculus version, and the matrix one my TA mentioned?", 2 * HOUR - 5 * MIN),
      msg("milo", "Sure. At one point on the curve it is a derivative:\n\n$$E_d = \\frac{dQ}{dP} \\cdot \\frac{P}{Q}$$\n\nConsumer surplus is the area above the price:\n\n$$CS = \\int_{0}^{Q^*} \\left( D(q) - P^* \\right) dq$$\n\nWith two goods you get a small matrix, one row for each good:\n\n$$\\begin{bmatrix} E_{11} & E_{12} \\\\ E_{21} & E_{22} \\end{bmatrix} = \\begin{bmatrix} -1.29 & 0.40 \\\\ 0.25 & -0.80 \\end{bmatrix}$$\n\nAnd a root, if demand is $Q = 100\\sqrt{25 - P}$: at $P = 9$ that's $100\\sqrt{16} = 400$.\n\n- Numbers on the diagonal: a good and its **own** price\n- The others: a good and the **other** one's price\n- Positive there means they are substitutes\n\nMore on it: [Khan Academy, price elasticity](https://www.khanacademy.org/economics-finance-domain/microeconomics/elasticity-tutorial)", 2 * HOUR - 6 * MIN),
    ],
  },
  {
    id: "c5", title: "Problem 6 from my worksheet", classId: "k3", at: now - 5 * HOUR, filesAt: now - 5 * HOUR - MIN,
    files: [{ id: F2, title: "IMG_2041.jpg", at: now - 5 * HOUR - MIN }, { id: F3, title: "Chapter 6 handout.pdf", at: now - 5 * HOUR - MIN }],
    messages: [msg("user", "Teach me this", 5 * HOUR + MIN), msg("milo", "This is problem 6: scores are normal, the mean is 70, the standard deviation is 5, and it asks for the share above 78.\n\n**The idea:** turn 78 into a z-score, then read the area to the right.\n\n1. $z = \\frac{78 - 70}{5} = 1.6$\n2. Area to the right of 1.6 is $0.0548$\n\nSo about **5.5%** of scores are above 78. Your handout has the same steps on page 3. Want to try problem 7 yourself?", 5 * HOUR)],
  },
  {
    id: "c2", title: "Getting ready for finals", classId: null, at: now - DAY, files: [{ id: F1, title: "Essay prompt.pdf", at: now - DAY - 5 * MIN }], filesAt: now - DAY - 5 * MIN,
    messages: [
      msg("user", "Write a short essay for this prompt", DAY + 24 * MIN),
      msg("milo", "Done. It argues that the New Deal changed what people expect from the government more than it ended the Depression. Two spots are in yellow for you to fill in.", DAY + 20 * MIN, { id: "d1", app: "doc", title: "What the New Deal Left Behind", classId: "k2" }),
      msg("user", "And slides on prices, a budget, cards and that normal curve", DAY + 18 * MIN),
      msg("milo", "“How Prices Send Messages”: 5 slides with what to say on each one.", DAY + 14 * MIN, { id: "s1", app: "slides", title: "How Prices Send Messages", classId: "k1" }),
      msg("milo", "Put in what you spent. The rest works itself out.", DAY + 12 * MIN, { id: "h1", app: "sheet", title: "Monthly budget", classId: null }),
      msg("milo", "4 cards on the ideas you missed last week.", DAY + 10 * MIN, { id: "t1", app: "study", title: "Microeconomics: key ideas", classId: "k1" }),
      msg("milo", "The shaded part is about 5.5%.", DAY + 8 * MIN, { id: "g1", app: "sketch", title: "P(X > 78) for N(70, 5)", classId: "k3" }),
      msg("milo", "I put today's lecture in your notes.", DAY, { id: "n1", app: "note", title: "Lecture 12: shifts in demand", classId: "k1" }),
    ],
  },
  {
    id: "c3", title: "Standard deviation in Python", classId: "k3", at: now - 2 * DAY,
    messages: [msg("user", "How do I get the sample standard deviation in Python?", 2 * DAY + MIN), msg("milo", "Python has it built in:\n\n```python\nimport statistics\n\nscores = [72, 85, 90, 66, 88]\nprint(statistics.stdev(scores))   # sample, divides by n - 1\nprint(statistics.pstdev(scores))  # population, divides by n\n```\n\nFor your class you almost always want `stdev`: your data is a sample.", 2 * DAY)],
  },
  { id: "c6", title: "Do my stats Problem Set 4", classId: "k3", at: now - 26 * HOUR, messages: [msg("user", "Do my stats Problem Set 4", 26 * HOUR + MIN), msg("milo", "I can do that on your Mac, in your own browser, while you do something else. You check it and you hand it in.", 26 * HOUR)] },
  { id: "c4", title: "Help me plan finals week", classId: null, at: now - 5 * DAY, messages: [msg("user", "Help me plan finals week", 5 * DAY + MIN), msg("milo", "Three exams in five days. Start with statistics: it's first, and it's the one with the most new material.\n\n- **Today:** 40 minutes on normal curves\n- **Tomorrow:** 30 minutes of history cards, then elasticity problems\n- **Wednesday:** one practice test, on the clock", 5 * DAY)] },
];
export const FILES: Record<string, FileRow[]> = {
  c2: [{ id: F1, title: "Essay prompt.pdf", kind: "pdf", at: now - DAY, state: "here" }],
  c5: [{ id: F2, title: "IMG_2041.jpg", kind: "picture", at: now - 5 * HOUR, state: "here" }, { id: F3, title: "Chapter 6 handout.pdf", kind: "pdf", at: now - 5 * HOUR, state: "away" }],
};
export const DOC: Doc = {
  kind: "essay", look: "MLA", title: "What the New Deal Left Behind", head: ["Maya Torres", "[YOUR PROFESSOR'S NAME]", "US History", "28 December 2026"],
  blocks: [
    { t: "p", text: "When Franklin Roosevelt took office in March 1933, about a quarter of American workers had no job. The New Deal did not end the Depression by itself. What it did change was the answer to a simple question: when the economy breaks, whose problem is it?" },
    { t: "p", text: "Before 1933, relief was mostly the work of churches, cities and states. The Social Security Act of 1935 made it a promise from the federal government. That promise outlived every one of the emergency programs around it." },
    { t: "table", text: "Three programs and what is left of them", rows: [["Program", "Year", "Today"], ["CCC", "1933", "Ended in 1942"], ["FDIC", "1933", "Still insures bank accounts"], ["Social Security", "1935", "Still pays retirement"]] },
    { t: "p", text: "[YOUR EXAMPLE: a New Deal project near where you grew up] shows how close to home it still is." },
  ],
  say: "It argues one clear point. Two spots are in yellow for you to fill in.",
};
const DECK: Deck = {
  kind: "slides", title: "How Prices Send Messages", theme: "ocean", by: "Maya Torres  ·  Microeconomics",
  slides: [
    { kind: "title", title: "How Prices Send Messages", sub: "Supply, demand and one cup of coffee", notes: "Hi, I'm Maya. I want to show you what a price says." },
    { kind: "number", title: "A dollar more cost the shop 50 cups", number: "-25%", sub: "cups sold after the price went from $4 to $5", notes: "One dollar more, and a quarter of the cups were gone." },
    { kind: "chart", title: "Sales fall as the price goes up", chart: { type: "bar", labels: ["$3", "$4", "$5", "$6"], series: [{ name: "Cups a day", values: [260, 200, 150, 95] }] }, take: "Every dollar costs more cups than the one before.", notes: "Read it left to right." },
    { kind: "compare", title: "Not everything reacts the same", cols: [{ head: "Elastic", points: ["Coffee from one shop", "Movie tickets"] }, { head: "Inelastic", points: ["Insulin", "Gas this week"] }], notes: "What could you buy instead? That's the whole difference." },
    { kind: "section", title: "What would you pay before you walked away?", notes: "Ask the room." },
  ],
};
const item = (x: Partial<StudyItem> & { prompt: string; answer: string }): StudyItem => ({ id: id("q"), kind: "card", skill: "", hint: "", steps: [], graph: null, ...x });
export const CARDS: StudyItem[] = [
  item({ skill: "Elasticity", prompt: "What does elastic demand mean?", answer: "Buyers react a lot: the amount changes by a bigger percent than the price." }),
  item({ skill: "Opportunity cost", prompt: "Opportunity cost", answer: "What you give up: the next best thing you could have done instead." }),
  item({ skill: "Equilibrium", prompt: "Where is the market price?", answer: "Where the amount buyers want equals the amount sellers bring, $Q_d = Q_s$." }),
  item({ skill: "Surplus", prompt: "Consumer surplus", answer: "What you would have paid minus what you did pay." }),
];
export const PRACTICE: StudyItem[] = [
  item({ kind: "problem", skill: "z-scores", prompt: "Test scores are normal with $\\mu = 70$ and $\\sigma = 5$. What is the z-score of 78?", answer: "1.6", hint: "How many standard deviations above the mean is it?", steps: [{ say: "Take the mean away.", write: "$78 - 70 = 8$" }, { say: "Divide by the standard deviation.", write: "$z = \\frac{8}{5} = 1.6$" }], graph: { type: "normal", mean: 70, sd: 5, shadeFrom: 78, shadeTo: null } }),
  item({ kind: "problem", skill: "Mean", prompt: "Find the mean of 4, 8, 9 and 11.", answer: "8", hint: "Add them, then divide by how many there are.", steps: [{ say: "Add them.", write: "$4 + 8 + 9 + 11 = 32$" }, { say: "Divide by four.", write: "$32 / 4 = 8$" }] }),
  item({ kind: "problem", skill: "Median", prompt: "Find the median of 3, 9, 4, 12 and 7.", answer: "7", hint: "Put them in order first.", steps: [{ say: "Put them in order.", write: "3, 4, 7, 9, 12" }, { say: "Take the middle one.", write: "**7**" }] }),
];
export const again = (l: StudyItem[]) => l.map((x) => ({ ...x, id: id("q") }));
const POINTS = [{ say: "A z-score says how many standard deviations a value is from the mean.", write: "$z = \\frac{x - \\mu}{\\sigma}$" }, { say: "Plus is above the mean, minus is below.", write: "$z = 1.6$: above. $z = -0.5$: below." }, { say: "The common mistake: dividing by the variance.", write: "Divide by $\\sigma$, never by $\\sigma^2$." }];
export const lib = (x: Pick<LibItem, "id" | "app" | "title" | "classId" | "data">, ago: number): LibItem => ({ ...x, created: now - ago, updated: now - ago });
const set = (title: string, subject: string, items: StudyItem[], mode: string, progress: unknown = null, lesson: unknown = undefined) => ({ set: { title, subject, items, say: "", ...(lesson ? { lesson } : {}) }, mode, progress });
export const LIB: LibItem[] = [
  lib({ id: "d1", app: "doc", title: DOC.title, classId: "k2", data: DOC }, DAY),
  lib({ id: "s1", app: "slides", title: DECK.title, classId: "k1", data: DECK }, DAY + HOUR),
  lib({ id: "t1", app: "study", title: "Microeconomics: key ideas", classId: "k1", data: set("Microeconomics: key ideas", "Economics", CARDS, "cards", { i: 1, lesson: -1, results: [{ correct: true, answer: "", feedback: "" }], left: null, finished: false, at: now }) }, DAY + 2 * HOUR),
  lib({ id: "t4", app: "study", title: "Learn: z-scores", classId: "k3", data: set("Learn: z-scores", "Statistics", again(PRACTICE), "learn", null, { points: POINTS }) }, 2 * DAY),
  lib({ id: "t2", app: "study", title: "Normal curves: practice", classId: "k3", data: set("Normal curves: practice", "Statistics", PRACTICE, "practice") }, 6 * DAY),
  lib({ id: "t3", app: "study", title: "Practice test: chapter 6", classId: "k3", data: set("Practice test: chapter 6", "Statistics", again(PRACTICE), "test") }, 6 * DAY + HOUR),
  lib({ id: "g1", app: "sketch", title: "P(X > 78) for N(70, 5)", classId: "k3", data: { title: "P(X > 78) for N(70, 5)", say: "The shaded part is about 5.5%.", graph: { type: "normal", mean: 70, sd: 5, shadeFrom: 78, shadeTo: null, xlabel: "Score" }, svg: null, image_prompt: null } }, 6 * DAY),
  lib({ id: "g2", app: "sketch", title: "A plant cell", classId: "k5", data: { title: "A plant cell", say: "The green ones make the sugar.", graph: null, image_prompt: null, svg: '<svg viewBox="0 0 800 500" xmlns="http://www.w3.org/2000/svg"><rect x="150" y="60" width="500" height="370" rx="50" fill="#34d399" fill-opacity="0.15" stroke="#34d399" stroke-width="3"/><circle cx="330" cy="230" r="70" fill="#a78bfa" fill-opacity="0.35" stroke="#c4b5fd" stroke-width="3"/><ellipse cx="520" cy="170" rx="55" ry="28" fill="#34d399" fill-opacity="0.45" stroke="#e9e9f1" stroke-width="2"/><rect x="440" y="250" width="160" height="130" rx="30" fill="#38bdf8" fill-opacity="0.25" stroke="#38bdf8" stroke-width="2"/><text x="330" y="236" text-anchor="middle" font-size="18" fill="#e9e9f1">Nucleus</text><text x="520" y="176" text-anchor="middle" font-size="16" fill="#e9e9f1">Chloroplast</text><text x="520" y="320" text-anchor="middle" font-size="18" fill="#e9e9f1">Vacuole</text></svg>' } }, 7 * DAY),
  lib({ id: "h1", app: "sheet", title: "Monthly budget", classId: null, data: { ...calc({ columns: ["What", "Planned", "Spent", "Left"], rows: [["Food", 300, 264, 36], ["Books", 120, 95, 25], ["Going out", 80, 92, -12], ["Total", 500, 451, 49]], f: { "0,3": "B2-C2", "1,3": "B3-C3", "2,3": "B4-C4", "3,1": "SUM(B2:B4)", "3,2": "SUM(C2:C4)", "3,3": "SUM(D2:D4)" }, fmt: ["text", "money", "money", "money"] }), title: "Monthly budget", say: "Put in what you spent. The rest works itself out.", chart: null } }, 9 * DAY),
  lib({ id: "p1", app: "planner", title: "Finals week", classId: null, data: { title: "Finals week", say: "Statistics first.", days: [{ date: at(0).slice(0, 10), label: "Today", tasks: [{ text: "Normal curves", kind: "study", minutes: 40 }] }, { date: at(1).slice(0, 10), label: "Tomorrow", tasks: [{ text: "History cards", kind: "review", minutes: 30 }, { text: "Problem Set 4", kind: "due" }] }] } }, 5 * DAY),
];
export const WORK: WorkItem[] = [{ id: "w1", title: "Problem Set 3", course: "Elementary Statistics", classId: "k3", of: "", said: "Do my stats problem set 3", at: now - 3 * DAY, updated: now - 3 * DAY, lines: [{ label: "Problem 1", answer: "z = 1.6", filled: true }, { label: "Problem 2", answer: "5.48%", filled: true }, { label: "Problem 3", answer: "Between 60.2 and 79.8", filled: true, check: true }, { label: "Problem 4", answer: "", filled: false, check: true }] }];
const D2L = "https://d2l.tcu.edu/";
export const DUES: Due[] = [
  { key: "a", title: "Reading Quiz 7", course: "US History", classId: "k2", due: at(-1), kind: "quiz", done: false, url: D2L, mine: false },
  { key: "f", title: "Discussion 5", course: "US History", classId: "k2", due: at(0), kind: "discussion", done: true, url: D2L, mine: false },
  { key: "g", title: "Lab report 3", course: "Biology", classId: "k5", due: at(0, 17, 0), kind: "assignment", done: false, url: D2L, mine: false },
  { key: "b", title: "Problem Set 4", course: "Elementary Statistics", classId: "k3", due: at(1), kind: "assignment", done: false, url: D2L, mine: false },
  { key: "c", title: "New Deal essay", course: "US History", classId: "k2", due: at(3), kind: "assignment", done: false, url: D2L, mine: false },
  { key: "my-d", title: "Office hours with my TA", course: "Microeconomics", classId: "k1", due: at(4, 14, 0), kind: "other", done: false, mine: true },
  { key: "h", title: "Rhetorical analysis draft", course: "English Composition II", classId: "k4", due: at(6), kind: "assignment", done: false, url: D2L, mine: false },
  { key: "e", title: "Midterm 2", course: "Microeconomics", classId: "k1", due: at(12, 9, 30), kind: "exam", done: false, url: D2L, mine: false },
];
export const NOTES: Note[] = [
  { id: "n1", title: "Lecture 12: shifts in demand", classId: "k1", course: "Microeconomics", body: "## What moves the curve\n- Income up: demand for normal goods shifts right\n- Price of a substitute up: shifts right\n\n## What doesn't\n- A price change alone is a move ALONG the curve, not a shift", at: now - DAY },
  { id: "n2", title: "Thesis ideas", classId: "k4", course: "English Composition II", body: "- The ad sells the feeling of being on time, not the watch\n- Look at who is missing from the picture", at: now - 3 * DAY },
];
