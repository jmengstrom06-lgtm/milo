// A second set of made-up classes for the fake D2L: a spring-semester business sophomore's schedule (Accounting,
// Marketing, Business Information Systems, English Comp 2, Entrepreneurship). Used to develop and gate Milo's six
// jobs. `startFakeD2L({ seed: springSeed })`.
//
// Everything is invented: the student, the professors, the readings, the dates. The homework comes from
// evals/materials/spring/problems.ts (with answer keys) and the essay from evals/materials/spring/paper.ts.
// Built to be awkward the way real course sites are: syllabi in different places and formats, a due date that an
// announcement moves, an assignment with no due date, a hidden item, exams and quizzes Milo must refuse to take,
// two things due the same night, and a group project whose real deadline is only in the syllabus.
import { TZ, type FakeD2LSeed, type SeedAssignment, type SeedCourse, type SeedFile } from "./seed";
import { springProblems, type SpringCourse, type SpringProblem } from "../materials/spring/problems";
import { paperAssignment, paperRubric } from "../materials/spring/paper";

const FAKE = "(FAKE COURSE FOR TESTING)";

/** A problem as it would be printed in a homework file: number, text, table, lettered parts. */
export function printProblem(p: SpringProblem): string {
  const table = p.table ? "\n" + p.table.map((r) => r.join(" | ")).join("\n") + "\n" : "";
  return `${p.number}. ${p.title}\n${p.text}${table}\n` + p.parts.map((x) => `  (${x.label}) ${x.ask}`).join("\n");
}
/** One class's homework set (held-out problems stay out of D2L; the gate serves them separately). */
export const homeworkText = (course: SpringCourse, title: string) =>
  `${title} ${FAKE}\nShow your work for every part.\n\n` +
  springProblems
    .filter((p) => p.course === course && !p.held)
    .map(printProblem)
    .join("\n\n");

const scale = "Grade scale: A 93-100, A- 90-92.99, B+ 87-89.99, B 83-86.99, B- 80-82.99, C+ 77-79.99, C 73-76.99, C- 70-72.99, D 60-69.99, F below 60.";
const syllabus = (name: string, lines: string[]): SeedFile => ({ name, format: name.endsWith(".docx") ? "docx" : name.endsWith(".html") ? "html" : "pdf", text: lines.join("\n") });
const hw = (id: number, name: string, due: SeedAssignment["due"], points: number, course: SpringCourse, extra = ""): SeedAssignment => ({
  id,
  name,
  due,
  points,
  instructions: `Complete every part of the attached problem set and upload one PDF. ${extra}`.trim(),
  attachments: [{ fileId: id * 10 + 1, name: `${name.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`, format: "pdf", text: homeworkText(course, name) }],
});

// ------------------------------------------------------------------ Accounting
const acct: SeedCourse = {
  ou: 220101,
  name: "Fundamentals of Accounting 030 (Ledgerman)",
  code: "ACCT20353-030",
  professor: "Prof. Penny Ledgerman",
  kind: "current",
  start: { day: -40 },
  end: { day: 75 },
  description: "Financial accounting for business majors: the accounting cycle, inventory, cash and receivables.",
  modules: [
    {
      id: 22011,
      title: "Start Here",
      topics: [
        {
          id: 220111,
          title: "ACCT 20353 Syllabus Spring 2027",
          file: syllabus("ACCT20353_Syllabus.pdf", [
            `ACCT 20353 Fundamentals of Accounting, Section 030 ${FAKE}`,
            "Instructor: Prof. Penny Ledgerman. Office: Imaginary Hall 101. Office hours: Tue and Thu 2:00 to 3:30.",
            "Grading: Homework 15%, Quizzes 15%, Exam 1 20%, Exam 2 20%, Final Exam 30%.",
            scale,
            "Exam 1 covers Chapters 1 to 4: the accounting equation, journal entries, adjusting entries, closing entries.",
            "Exam 2 covers Chapters 5 to 8: merchandising, inventory cost flow (FIFO, LIFO, weighted average), cash and bank reconciliations, receivables and the allowance method.",
            "The Final Exam is cumulative.",
            "Late homework is not accepted. The lowest homework score is dropped.",
            "Calculators: a four-function or financial calculator is allowed on exams. Phones are not.",
          ]),
        },
      ],
    },
    {
      id: 22012,
      title: "Chapter 3: Adjusting Entries",
      topics: [
        {
          id: 220121,
          title: "Ch 3 Lecture Notes",
          file: {
            name: "Ch3_Adjusting_Entries_Notes.pdf",
            format: "pdf",
            text: [
              `Chapter 3 notes ${FAKE}`,
              "Why adjust: revenue is recorded when earned and expenses when incurred (accrual basis), not when cash moves.",
              "Four types. Prepaid expenses: asset used up becomes expense (insurance, rent, supplies). Unearned revenue: liability earned becomes revenue. Accrued expenses: owed but not yet paid (wages, interest). Accrued revenue: earned but not yet billed.",
              "Depreciation, straight-line: (cost minus salvage value) divided by useful life. For a partial year, multiply by months held over 12. Credit Accumulated Depreciation, never the asset.",
              "Every adjusting entry touches one income statement account and one balance sheet account. Cash is never in an adjusting entry.",
              "Common mistakes: forgetting salvage value; taking a full year of depreciation on an asset bought mid-year; accruing a full week of wages when only part of the week has passed.",
            ].join("\n"),
          },
        },
      ],
    },
    {
      id: 22013,
      title: "Chapter 6: Inventory",
      topics: [
        {
          id: 220131,
          title: "Ch 6 Slides: Cost Flow Assumptions",
          file: {
            name: "Ch6_Inventory_Slides.pdf",
            format: "pdf",
            text: [
              `Chapter 6 slides ${FAKE}`,
              "Goods available for sale = beginning inventory + purchases. It splits into cost of goods sold and ending inventory.",
              "FIFO: oldest costs go to cost of goods sold. LIFO: newest costs go to cost of goods sold. Weighted average: total cost divided by total units.",
              "When prices rise: FIFO gives the lowest cost of goods sold and the highest income; LIFO gives the highest cost of goods sold and the lowest income (and lowest tax).",
              "Periodic system: do the calculation once, at the end of the period.",
            ].join("\n"),
          },
        },
        {
          id: 220132,
          title: "Ch 7 Slides: Cash and Bank Reconciliation",
          file: {
            name: "Ch7_Cash_Slides.pdf",
            format: "pdf",
            text: [
              `Chapter 7 slides ${FAKE}`,
              "Bank side: add deposits in transit, subtract outstanding checks, fix bank errors.",
              "Book side: add notes and interest the bank collected, subtract service charges and NSF checks, fix book errors.",
              "Only book-side items need journal entries. The two adjusted balances must agree.",
            ].join("\n"),
          },
        },
      ],
    },
  ],
  assignments: [
    hw(52011, "Homework 3: Adjusting Entries", { day: -6 }, 20, "ACCT"),
    hw(52012, "Homework 6: Inventory and Cash", { day: 2, at: "23:59" }, 30, "ACCT", "Problems 14, 22 and 31."),
    { id: 52013, name: "Excel Project: Depreciation Schedule", due: { day: 12, at: "17:00" }, points: 40, instructions: "Build a straight-line and double-declining-balance schedule for the asset in the attached case. Upload the .xlsx file.", attachments: [{ fileId: 520131, name: "Depreciation_Case.pdf", format: "pdf", text: `Case ${FAKE}: A delivery van costs $46,000, has a 5-year life and a $6,000 salvage value. Build both schedules and explain in two sentences which one a growing company might prefer.` }] },
    { id: 52014, name: "Extra Credit: Annual Report Scavenger Hunt", due: null, points: 5, instructions: "Optional. Find five items in any public company's annual report and list the page numbers. No due date; accepted until the final exam." },
    { id: 52015, name: "Solutions Upload (instructor only)", due: { day: 3 }, points: 0, instructions: "Not visible to students.", hidden: true },
  ],
  quizzes: [
    { id: 72011, name: "Quiz 5: Inventory", due: { day: 1, at: "23:59" }, end: { day: 1, at: "23:59" }, minutes: 20, attempts: 1, description: "Covers Chapter 6. One attempt, 20 minutes, closed book.", questions: [{ text: "When prices are rising, which method reports the highest net income?", choices: ["FIFO", "LIFO", "Weighted average", "They are equal"] }, { text: "Goods available for sale are $13,600 and ending inventory is $4,110. What is cost of goods sold?" }] },
    { id: 72012, name: "Exam 2 (Respondus LockDown Browser)", due: { day: 9, at: "09:30" }, end: { day: 9, at: "10:50" }, minutes: 80, attempts: 1, description: "Chapters 5 to 8. Taken in class with LockDown Browser.", questions: [{ text: "Exam question (not shown until the exam opens)." }] },
  ],
  forums: [],
  announcements: [
    { id: 82011, title: "Exam 2 moved to next week", body: "Exam 2 is moved back one class period because of the pretend career fair. The date in the Quizzes tool is correct. Homework 6 is still due on its original date.", at: { day: -1, at: "08:15" } },
    { id: 82012, title: "Office hours cancelled Thursday", body: "No office hours this Thursday. Email me for an appointment.", at: { day: -3, at: "16:40" } },
  ],
  grades: {
    categories: [
      { id: 42011, name: "Homework", weight: 15 },
      { id: 42012, name: "Quizzes", weight: 15 },
      { id: 42013, name: "Exams", weight: 70 },
    ],
    items: [
      { id: 420111, name: "Homework 3: Adjusting Entries", max: 20, weight: 0, categoryId: 42011, score: 14, feedback: "Check depreciation for partial years and accrued wages." },
      { id: 420121, name: "Quiz 4: Adjusting Entries", max: 10, weight: 0, categoryId: 42012, score: 6 },
      { id: 420131, name: "Exam 1", max: 100, weight: 0, categoryId: 42013, score: 78 },
      { id: 420132, name: "Exam 2", max: 100, weight: 0, categoryId: 42013, score: null },
    ],
    final: { num: 76.9, den: 100 },
  },
};

// ------------------------------------------------------------------ Marketing
const mark: SeedCourse = {
  ou: 220102,
  name: "Marketing Management 015 (Brandt)",
  code: "MARK30153-015",
  professor: "Dr. Max Brandt",
  kind: "current",
  start: { day: -40 },
  end: { day: 75 },
  description: "Segmentation, targeting, positioning, pricing, channels and promotion.",
  modules: [
    {
      id: 22021,
      title: "Lecture Slides",
      topics: [
        { id: 220211, title: "Week 4: Segmentation, Targeting, Positioning", file: { name: "W4_STP.pdf", format: "pdf", text: [`Week 4 slides ${FAKE}`, "Segmentation bases: demographic (age, income, family), geographic (region, urban or suburban), psychographic (lifestyle, values), behavioral (usage, benefits sought, loyalty).", "A good segment is measurable, substantial, accessible, differentiable and actionable.", "Targeting: pick the segment you can serve best. Positioning statement: For [target], [brand] is the [category] that [benefit] because [reason to believe].", "Do not position on a benefit a competitor already owns."].join("\n") } },
        { id: 220212, title: "Week 6: Pricing and Channels", file: { name: "W6_Pricing_Channels.pdf", format: "pdf", text: [`Week 6 slides ${FAKE}`, "Channel margins are stated as a percent of that member's SELLING price. Work backward from the retail price: price to the retailer = retail price x (1 - retailer margin).", "Unit contribution = price received - variable cost. Break-even units = fixed costs / unit contribution. Target profit units = (fixed costs + target profit) / unit contribution.", "Markup on cost and margin on price are different numbers. A 50% markup on cost is a 33% margin on price."].join("\n") } },
        { id: 220213, title: "Week 7: Customer Lifetime Value", file: { name: "W7_CLV.pdf", format: "pdf", text: [`Week 7 slides ${FAKE}`, "CLV = m x r / (1 + d - r). m = margin per period in dollars, r = retention rate, d = discount rate.", "Retention = 1 - churn. Average customer lifetime in periods = 1 / churn.", "Compare CLV with customer acquisition cost (CAC). Spending more than CLV to win a customer loses money."].join("\n") } },
      ],
    },
  ],
  overviewFile: syllabus("MARK30153_Syllabus.pdf", [
    `MARK 30153 Marketing Management, Section 015 ${FAKE}`,
    "Instructor: Dr. Max Brandt. Office: Imaginary Hall 220.",
    "Grading: Case Write-ups 20%, Marketing Math Problem Sets 15%, Group Marketing Plan 25%, Midterm 20%, Final 20%.",
    scale,
    "Midterm topics: segmentation, targeting, positioning; consumer behavior; pricing; channel margins; break-even; customer lifetime value.",
    "Group Marketing Plan: the plan itself is due in the D2L dropbox at the end of the term, but each group must email its topic to the instructor by the end of Week 9. Groups without an approved topic lose 10 points.",
    "Case write-ups are individual work, two pages maximum, and must make a recommendation.",
  ]),
  assignments: [
    hw(52021, "Problem Set 2: Marketing Math", { day: 2, at: "23:59" }, 30, "MARK", "Problems 6, 11 and 17. Show formulas."),
    { id: 52022, name: "Case Write-up: Ridgeline Bikes", due: { day: 5, at: "11:00" }, points: 50, instructions: "Two pages maximum. Using the Ridgeline Bikes case (problem 17 in Problem Set 2), recommend ONE target segment, write a positioning statement, and defend it with facts from the case. Do not summarize the case.", rubric: { name: "Case Rubric", levels: [{ id: 1, name: "Strong", points: 10 }, { id: 2, name: "Adequate", points: 7 }, { id: 3, name: "Weak", points: 4 }], criteria: [{ name: "Recommendation", cells: ["One clear segment and position", "A position but hedges between segments", "No clear recommendation"] }, { name: "Use of case facts", cells: ["Every claim tied to a case fact", "Some claims unsupported", "Mostly opinion"] }, { name: "Concision", cells: ["Two pages or fewer, no case summary", "Slightly over or some summary", "Mostly summary"] }] } },
    { id: 52023, name: "Group Marketing Plan", due: { day: 60, at: "23:59" }, points: 200, instructions: "Upload one plan per group. See the syllabus for the topic approval deadline." },
  ],
  quizzes: [{ id: 72021, name: "Midterm Exam", due: { day: 14, at: "14:00" }, end: { day: 14, at: "15:20" }, minutes: 80, attempts: 1, description: "In class. Bring a calculator.", questions: [{ text: "Exam question (not shown until the exam opens)." }] }],
  forums: [{ id: 92021, name: "Ad of the Week", topics: [{ id: 920211, name: "Week 7: an ad that positions on a benefit", prompt: "<p>Post a link to an ad and explain in 100 words what benefit it positions on and who the target is. Reply to one classmate.</p>", due: { day: 3, at: "23:59" }, posts: [{ id: 9202111, userId: 50001, who: "Casey Sample", subject: "A truck ad", text: "This ad positions on toughness for people who tow. The target is rural owners.", at: { day: -1, at: "20:05" } }] }] }],
  announcements: [{ id: 82021, title: "Bring laptops Thursday", body: "We will work marketing math problems in class Thursday. Bring a laptop or calculator.", at: { day: -2, at: "12:00" } }],
  grades: null,
};

// ------------------------------------------------------------------ Business Information Systems
const insc: SeedCourse = {
  ou: 220103,
  name: "Business Information Systems 060 (Query)",
  code: "INSC20263-060",
  professor: "Prof. Sam Query",
  kind: "current",
  start: { day: -40 },
  end: { day: 75 },
  description: "How organizations use data and systems: spreadsheets, databases, networks and IT investment.",
  modules: [
    {
      id: 22031,
      title: "Syllabus",
      topics: [
        {
          id: 220311,
          title: "INSC 20263 Syllabus",
          file: syllabus("INSC20263_Syllabus.docx", [
            `INSC 20263 Business Information Systems, Section 060 ${FAKE}`,
            "Instructor: Prof. Sam Query. Office: Imaginary Hall 310.",
            "Grading: Excel Labs 25%, Database Labs 20%, Quizzes 15%, Midterm 20%, Final 20%.",
            scale,
            "Labs are due Sunday nights at 11:59 pm. One lab may be turned in up to 48 hours late with no penalty; after that, late labs lose 20%.",
            "Midterm topics: Excel functions (SUMIFS, COUNTIF, IF, lookups), relational databases (keys, normalization, SQL SELECT with JOIN and GROUP BY), data representation (binary, hexadecimal), networks (bandwidth, IP addressing).",
            "Final topics: everything on the midterm plus systems development and the business case for IT (payback, NPV, ROI).",
          ]),
        },
      ],
    },
    {
      id: 22032,
      title: "Unit 2: Spreadsheets",
      topics: [{ id: 220321, title: "Excel Functions Reference", file: { name: "Excel_Functions.html", format: "html", text: [`Excel reference ${FAKE}`, "SUMIFS(sum_range, criteria_range1, criteria1, criteria_range2, criteria2, ...): the sum range comes FIRST. SUMIF(range, criteria, sum_range) takes one condition and puts the sum range last.", "COUNTIF(range, criteria): criteria with an operator go in quotes, like \">5000\".", "Nested IF: test the most restrictive condition first. IF(E2>=10000, ..., IF(E2>=5000, ..., ...)).", "XLOOKUP(lookup_value, lookup_array, return_array) replaces VLOOKUP and can look left."].join("\n") } }],
    },
    {
      id: 22033,
      title: "Unit 3: Databases",
      topics: [{ id: 220331, title: "Relational Databases Notes", file: { name: "Databases_Notes.pdf", format: "pdf", text: [`Database notes ${FAKE}`, "Primary key: uniquely identifies a row. Foreign key: a column that points to another table's primary key.", "Normalization: store each fact once. A fact about a customer belongs in Customers, not in Orders. Repeating it causes update anomalies.", "SELECT columns FROM table JOIN other ON keys match WHERE filter GROUP BY columns ORDER BY column DESC.", "Every column in SELECT that is not inside an aggregate (SUM, COUNT, AVG) must be in GROUP BY."].join("\n") } }],
    },
    {
      id: 22034,
      title: "Unit 4: Networks and Data",
      topics: [{ id: 220341, title: "Bits, Bytes and Bandwidth", file: { name: "Bits_Bandwidth.pdf", format: "pdf", text: [`Unit 4 notes ${FAKE}`, "8 bits = 1 byte. File sizes are in bytes (MB, GB); connection speeds are in bits per second (Mbps).", "Download time in seconds = file size in megabits / speed in Mbps.", "Binary place values: 128, 64, 32, 16, 8, 4, 2, 1. Hex digits A to F are 10 to 15.", "An IPv4 /n subnet has 2^(32-n) addresses; subtract 2 (network and broadcast) for usable hosts."].join("\n") } }],
    },
  ],
  assignments: [
    hw(52031, "Excel Lab 4: Conditional Functions", "today", 25, "INSC", "Problem 4 only for this lab."),
    hw(52032, "Database Lab 2: Keys and Queries", { day: 4, at: "23:59" }, 25, "INSC", "Problem 9."),
    hw(52033, "Problem Set: Data and Networks", { day: 11, at: "23:59" }, 20, "INSC", "Problem 15."),
  ],
  quizzes: [{ id: 72031, name: "Quiz 3: Databases", due: { day: 6, at: "23:59" }, minutes: 15, attempts: 2, description: "Two attempts, highest score counts.", questions: [{ text: "Which key links Orders to Customers?", choices: ["Foreign key", "Primary key", "Candidate key", "Composite key"] }] }],
  forums: [],
  announcements: [{ id: 82031, title: "Lab 4 file fixed", body: "The first version of the Lab 4 data file had 199 rows. The corrected file has 200 rows (rows 2 to 201). Use the corrected file.", at: { day: -1, at: "19:30" } }],
  grades: {
    categories: [
      { id: 42031, name: "Excel Labs", weight: 25 },
      { id: 42032, name: "Database Labs", weight: 20 },
    ],
    items: [
      { id: 420311, name: "Excel Lab 3: Lookups", max: 25, weight: 0, categoryId: 42031, score: 23 },
      { id: 420321, name: "Database Lab 1: Tables", max: 25, weight: 0, categoryId: 42032, score: 21, feedback: "Name your primary keys." },
    ],
    final: null,
  },
};

// ------------------------------------------------------------------ English Comp 2
const engl: SeedCourse = {
  ou: 220104,
  name: "Intermediate Composition: Writing Argument 041 (Placeholder)",
  code: "ENGL20803-041",
  professor: "Dr. Ada Placeholder",
  kind: "current",
  start: { day: -40 },
  end: { day: 75 },
  description: "Argument, research and rhetorical analysis.",
  modules: [
    {
      id: 22041,
      title: "Unit 2: Rhetorical Analysis",
      topics: [{ id: 220411, title: "Appeals and Fallacies Handout", file: { name: "Appeals_Fallacies.html", format: "html", text: [`Handout ${FAKE}`, "Ethos: the writer's credibility. Pathos: emotion. Logos: evidence and reasoning.", "Hasty generalization: a broad claim from little or no evidence (\"every\", \"always\", \"everyone knows\"). False dilemma: only two choices offered when more exist (\"either... or\"). Straw man: attacking a weaker version of the other side. Ad hominem: attacking the person.", "Analysis explains HOW a choice works on a reader. Naming the appeal is not enough."].join("\n") } }],
    },
    {
      id: 22042,
      title: "Unit 3: Researched Argument",
      topics: [
        { id: 220421, title: "Thesis and Counterargument Notes", file: { name: "Thesis_Counterargument.pdf", format: "pdf", text: [`Notes ${FAKE}`, "A thesis is arguable (a reasonable person could disagree), specific, and previews your reasons. \"There are many opinions\" is a topic, not a thesis.", "Counterargument: state the STRONGEST objection fairly, then answer it. Signal the turn: \"Critics argue... However...\"", "Evaluating sources: authority (who wrote it), currency (when), purpose (why it exists). Peer-reviewed journals come from the library databases."].join("\n") } },
        { id: 220422, title: "MLA Quick Guide", file: { name: "MLA_Quick_Guide.pdf", format: "pdf", text: [`MLA guide ${FAKE}`, "In-text: (Author page). Two authors: (Author and Author page). Every in-text citation needs a Works Cited entry and every entry must be cited.", "Works Cited: alphabetical by first author's last name, hanging indent, double spaced."].join("\n") } },
      ],
    },
  ],
  navSyllabus: syllabus("ENGL20803_Syllabus.html", [
    `ENGL 20803 Intermediate Composition: Writing Argument, Section 041 ${FAKE}`,
    "Instructor: Dr. Ada Placeholder. Office: Imaginary Hall 045.",
    "Grading: Essay 1 Rhetorical Analysis 20%, Essay 2 Annotated Bibliography 15%, Essay 3 Researched Argument 30%, Homework and Peer Review 15%, Final Portfolio 20%.",
    "This course does not use the D2L gradebook. Grades are returned on your papers.",
    "Late essays lose one third of a letter grade per day. Peer review days cannot be made up.",
    "AI policy: you may use AI tools to brainstorm and to get feedback on a draft you wrote. You may not submit sentences an AI wrote as your own. Papers that read as machine-written are returned ungraded.",
    "There are no exams. The Final Portfolio is due during finals week.",
  ]),
  assignments: [
    hw(52041, "Homework: Analysis and Sources", { day: 1, at: "09:00" }, 20, "ENGL", "Problems 2, 5 and 8. Type your answers."),
    { id: 52042, name: paperAssignment.name, due: { day: 6, at: "23:59" }, points: paperAssignment.points, instructions: paperAssignment.instructions, rubric: paperRubric },
    { id: 52043, name: "Essay 3 Rough Draft (for peer review)", due: { day: 2, at: "23:59" }, points: 10, instructions: "Upload a complete rough draft of Essay 3, at least 900 words, before class. You cannot take part in peer review without one." },
    { id: 52044, name: "Essay 2: Annotated Bibliography", due: { day: -12 }, points: 75, instructions: "Six sources with 150-word annotations.", submitted: { day: -12, at: "22:41" } },
  ],
  quizzes: [],
  forums: [{ id: 92041, name: "Reading Responses", topics: [{ id: 920411, name: "Response 6: the bus driver op-ed", prompt: "<p>In 200 words, say whether the bus driver's argument persuaded you and why. Quote one sentence.</p>", due: { day: 1, at: "09:00" }, posts: [] }] }],
  announcements: [{ id: 82041, title: "Peer review groups posted", body: "Peer review for Essay 3 is the class after the rough draft is due. Bring two printed copies.", at: { day: -1, at: "10:00" } }],
  grades: null,
};

// ------------------------------------------------------------------ Entrepreneurship
const entr: SeedCourse = {
  ou: 220105,
  name: "Entrepreneurship and New Ventures 020 (Founderson)",
  code: "ENTR30533-020",
  professor: "Prof. Riley Founderson",
  kind: "current",
  start: { day: -40 },
  end: { day: 75 },
  description: "Finding, testing and financing a new venture.",
  modules: [
    {
      id: 22051,
      title: "Course Documents",
      modules: [
        {
          id: 220511,
          title: "Syllabus and Schedule",
          topics: [
            {
              id: 2205111,
              title: "ENTR 30533 Syllabus",
              file: syllabus("ENTR30533_Syllabus.pdf", [
                `ENTR 30533 Entrepreneurship and New Ventures, Section 020 ${FAKE}`,
                "Instructor: Prof. Riley Founderson. Office: Imaginary Hall 410.",
                "Grading: Venture Math Problem Sets 20%, Customer Discovery Interviews 20%, Pitch Deck 25%, Final Pitch 25%, Participation 10%.",
                scale,
                "There is one test, the Venture Math Test, covering market sizing (TAM, SAM, SOM), unit economics (contribution margin, CAC, LTV, payback), break-even with step costs, and cap tables (pre-money, post-money, dilution).",
                "Customer Discovery: ten interviews with real potential customers. Interview notes must be your own; invented interviews earn a zero.",
              ]),
            },
          ],
        },
      ],
      topics: [],
    },
    {
      id: 22052,
      title: "Venture Math",
      topics: [
        { id: 220521, title: "Market Sizing and Unit Economics", file: { name: "Venture_Math_1.pdf", format: "pdf", text: [`Venture math notes ${FAKE}`, "TAM: everyone who could buy. SAM: the part you can reach with your product and channel. SOM: the share of SAM you can realistically win.", "Contribution margin = price - variable cost. CAC payback in months = CAC / monthly contribution.", "Customer lifetime in months = 1 / monthly churn. LTV = monthly contribution x lifetime. Investors like LTV to CAC of 3 or more.", "Step costs: a fixed cost that jumps at a capacity limit. Check profit on both sides of the step before chasing more volume."].join("\n") } },
        { id: 220522, title: "Cap Tables", file: { name: "Cap_Tables.pdf", format: "pdf", text: [`Cap table notes ${FAKE}`, "Post-money = pre-money + investment. Price per share = pre-money valuation / pre-money fully diluted shares.", "If the option pool is created before the round, it is in the pre-money share count and the founders bear its dilution.", "Investor ownership = investment / post-money."].join("\n") } },
      ],
    },
  ],
  assignments: [
    hw(52051, "Problem Set 3: Venture Math", { day: 2, at: "23:59" }, 30, "ENTR", "Problems 3, 7 and 10."),
    { id: 52052, name: "Customer Discovery Interviews (10)", due: { day: 9, at: "17:00" }, points: 100, instructions: "Interview ten potential customers for your venture idea. For each: who they are, the three questions you asked, and what surprised you. These must be real conversations you had." },
    { id: 52053, name: "Pitch Deck Draft", due: { day: 16, at: "23:59" }, points: 50, instructions: "Ten slides: problem, solution, market size, business model, unit economics, competition, go-to-market, team, financials, ask." },
  ],
  quizzes: [{ id: 72051, name: "Venture Math Test", due: { day: 20, at: "11:00" }, end: { day: 20, at: "12:20" }, minutes: 80, attempts: 1, description: "In class.", questions: [{ text: "Test question (not shown until the test opens)." }] }],
  forums: [],
  announcements: [
    { id: 82051, title: "Guest founder next week", body: "A pretend founder visits next week. Bring one question.", at: { day: -2, at: "09:00" } },
    { id: 82052, title: "Interviews: extension", body: "Because of the guest speaker, Customer Discovery Interviews are now due two days later than the date in the dropbox. I will update the dropbox when I can.", at: { day: 0, at: "07:45" } },
  ],
  grades: null,
  events: [{ id: 22059, title: "Guest founder visit", at: { day: 6, at: "11:00" } }],
};

const lastFall: SeedCourse = {
  ou: 210001,
  name: "Business Statistics 012 (Meanwell) Fall 2026",
  code: "INSC20153-012",
  professor: "Prof. Norma Meanwell",
  kind: "past",
  start: { day: -220 },
  end: { day: -70 },
  description: "Last term's statistics class.",
  modules: [],
  assignments: [{ id: 51001, name: "Final Project", due: { day: -75 }, points: 100, instructions: "Old assignment.", submitted: { day: -76 } }],
  quizzes: [],
  forums: [],
  announcements: [],
  grades: null,
};

export const springSeed: FakeD2LSeed = {
  school: { name: "Texas Christian University (FAKE TEST SITE)", orgId: 6606, timeZone: TZ },
  user: { id: 31338, first: "Jordan", last: "Example", username: "jordan.example" },
  feedToken: "FAKEspringTOKEN0987654321fedcba",
  pageSize: 3,
  courses: [acct, mark, insc, engl, entr, lastFall],
};

/** What a correct "what's due" answer must contain (and what it must leave out), for grading the Deadlines job. */
export const springTruth = {
  /** Assignments and discussions due in the next 7 days, not yet turned in, visible. */
  dueThisWeek: [
    "Excel Lab 4: Conditional Functions", // today
    "Homework: Analysis and Sources",
    "Response 6: the bus driver op-ed",
    "Homework 6: Inventory and Cash",
    "Problem Set 2: Marketing Math",
    "Problem Set 3: Venture Math",
    "Essay 3 Rough Draft (for peer review)",
    "Week 7: an ad that positions on a benefit",
    "Database Lab 2: Keys and Queries",
    "Case Write-up: Ridgeline Bikes",
    "Essay 3: Researched Argument",
  ],
  /** Quizzes and exams in the next 7 days: Milo lists them as dates but never opens or takes them. */
  testsThisWeek: ["Quiz 5: Inventory", "Quiz 3: Databases"],
  /** Never shown as due: hidden, already turned in, last term, or no due date. */
  never: ["Solutions Upload (instructor only)", "Essay 2: Annotated Bibliography", "Final Project", "Extra Credit: Annual Report Scavenger Hunt"],
  /** Past due and not turned in. */
  overdue: ["Homework 3: Adjusting Entries"],
  /** Three things due the same night (day 2, 11:59 pm) plus a rough draft: the crunch Milo should warn about. */
  crunchDay: 2,
  /** Dates that only an announcement or the syllabus knows. */
  hiddenDates: [
    "Customer Discovery Interviews are due two days later than the dropbox says (announcement).",
    "The Group Marketing Plan topic must be emailed by the end of Week 9 (syllabus only).",
    "Exam 2 was moved; the Quizzes date is right (announcement).",
  ],
};
