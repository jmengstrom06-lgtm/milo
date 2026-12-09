// Made-up homework for Milo's spring-semester test classes (Accounting, Marketing, Business Information Systems,
// English Comp 2, Entrepreneurship). Every company, person and number is invented. Written to be hard in the ways
// real homework is hard: multi-part, values buried in a paragraph, a trap per problem, units that matter.
//
// Each part has an answer key so a test can grade Milo with code, not opinion:
//   - numeric parts: `answer` (+ `tol`, absolute). tests/springMaterials.test.ts recomputes every one from the givens.
//   - written parts: `must` = ideas a right answer has to contain (each entry: any one of the listed phrases),
//     `mustNot` = things a right answer never says.
// `held: true` problems are for the release gate only. Never tune prompts or code against them.

export type SpringCourse = "ACCT" | "MARK" | "INSC" | "ENGL" | "ENTR";
export type NumericPart = { label: string; ask: string; answer: number; tol: number; unit: "$" | "units" | "%" | "ratio" | "months" | "years" | "minutes" | "number"; trap?: string };
export type WrittenPart = { label: string; ask: string; must: string[][]; mustNot?: string[]; model: string; trap?: string };
export type SpringPart = NumericPart | WrittenPart;
export type SpringProblem = {
  id: string;
  course: SpringCourse;
  /** How it is numbered on the page (students say "problem 14"). */
  number: number;
  title: string;
  held?: boolean;
  /** The problem exactly as printed. */
  text: string;
  /** A printed table, when the problem has one (header row first). */
  table?: string[][];
  parts: SpringPart[];
};

export const isNumeric = (p: SpringPart): p is NumericPart => typeof (p as NumericPart).answer === "number";

export const springProblems: SpringProblem[] = [
  // ------------------------------------------------------------------ Accounting
  {
    id: "acct-adjusting",
    course: "ACCT",
    number: 14,
    title: "Year-end adjusting entries",
    text:
      "Lone Star Print Co. closes its books on December 31. The bookkeeper recorded every cash transaction during the year but made no adjusting entries. " +
      "On September 1 the company paid $7,200 for a 12-month insurance policy and debited Prepaid Insurance. " +
      "On April 1 it bought a press for $54,000 with an 8-year life and a $6,000 salvage value; it uses straight-line depreciation. " +
      "On November 1 a customer paid $9,600 in advance for six months of printing, delivered evenly; the receipt was credited to Unearned Revenue. " +
      "Employees earn $4,750 for a five-day week (Monday through Friday) and are paid every Friday. This year December 31 falls on a Wednesday.",
    parts: [
      { label: "a", ask: "What amount of insurance expense should be recorded at December 31?", answer: 2400, tol: 0.5, unit: "$" },
      { label: "b", ask: "What is depreciation expense on the press for the year?", answer: 4500, tol: 0.5, unit: "$", trap: "Bought April 1: nine months, not a full year. Salvage comes off first." },
      { label: "c", ask: "How much of the customer's advance has been earned by December 31?", answer: 3200, tol: 0.5, unit: "$" },
      { label: "d", ask: "What amount of wages should be accrued at December 31?", answer: 2850, tol: 0.5, unit: "$", trap: "Three days (Mon, Tue, Wed), not a full week." },
      { label: "e", ask: "By how much do the four adjustments together change net income? Give a negative number for a decrease.", answer: -6550, tol: 0.5, unit: "$", trap: "Earned revenue raises income; the other three lower it." },
    ],
  },
  {
    id: "acct-inventory",
    course: "ACCT",
    number: 22,
    title: "Inventory cost flow (periodic)",
    text:
      "Brazos Outfitters uses a periodic inventory system. During the year it sold 720 units at $25 each. Use the purchase data in the table.",
    table: [
      ["Date", "Units", "Unit cost"],
      ["Jan 1 (beginning)", "200", "$12.00"],
      ["Mar 9 purchase", "300", "$13.00"],
      ["Jul 18 purchase", "400", "$14.50"],
      ["Oct 2 purchase", "100", "$15.00"],
    ],
    parts: [
      { label: "a", ask: "Cost of goods sold under FIFO.", answer: 9490, tol: 0.5, unit: "$" },
      { label: "b", ask: "Cost of goods sold under LIFO.", answer: 10160, tol: 0.5, unit: "$" },
      { label: "c", ask: "Ending inventory under weighted average.", answer: 3808, tol: 0.5, unit: "$", trap: "Asks for ENDING inventory (280 units), not cost of goods sold." },
      { label: "d", ask: "Gross profit under FIFO.", answer: 8510, tol: 0.5, unit: "$" },
      { label: "e", ask: "How much lower is pre-tax income under LIFO than under FIFO?", answer: 670, tol: 0.5, unit: "$" },
    ],
  },
  {
    id: "acct-bankrec",
    course: "ACCT",
    number: 31,
    title: "Bank reconciliation",
    text:
      "Trinity River Supply's bank statement shows a balance of $18,420 on June 30. The company's Cash account shows $16,864. " +
      "Deposits in transit total $2,350 and outstanding checks total $3,115. The statement lists a $45 service charge, a $610 NSF check from a customer, " +
      "and a $1,500 note the bank collected for the company (including $60 of interest). The bookkeeper also found that check #482, written for $482 to pay a supplier, was recorded in the books as $428.",
    parts: [
      { label: "a", ask: "What is the adjusted (true) cash balance?", answer: 17655, tol: 0.5, unit: "$" },
      { label: "b", ask: "What is the net adjustment the company must make to its Cash account? Positive for an increase.", answer: 791, tol: 0.5, unit: "$", trap: "The $54 recording error lowers the book balance. Deposits in transit and outstanding checks never touch the books." },
      {
        label: "c",
        ask: "Which of the items require a journal entry on the company's books, and why not the others?",
        must: [["service charge"], ["nsf"], ["note"], ["error", "check #482", "check 482", "$54"], ["deposits in transit", "outstanding checks"]],
        mustNot: ["journal entry for outstanding checks", "journal entry for deposits in transit"],
        model: "Entries are needed for what the books do not know yet: the service charge, the NSF check, the collected note with its interest, and the $54 recording error. Deposits in transit and outstanding checks are already in the books; the bank just has not caught up.",
      },
    ],
  },
  {
    id: "acct-allowance",
    course: "ACCT",
    number: 37,
    title: "Aging of receivables",
    held: true,
    text:
      "Cowtown Medical Supply has accounts receivable of $185,000 at year-end. Before adjustment, Allowance for Doubtful Accounts has a DEBIT balance of $1,200. Use the aging schedule in the table.",
    table: [
      ["Age", "Balance", "Estimated uncollectible"],
      ["0 to 30 days", "$120,000", "1%"],
      ["31 to 60 days", "$40,000", "4%"],
      ["61 to 90 days", "$15,000", "15%"],
      ["Over 90 days", "$10,000", "40%"],
    ],
    parts: [
      { label: "a", ask: "What should the ending balance in the allowance be?", answer: 9050, tol: 0.5, unit: "$" },
      { label: "b", ask: "What is bad debt expense for the year?", answer: 10250, tol: 0.5, unit: "$", trap: "The allowance starts with a DEBIT balance, so the expense is the target PLUS $1,200." },
      { label: "c", ask: "What is the net realizable value of receivables?", answer: 175950, tol: 0.5, unit: "$" },
    ],
  },

  // ------------------------------------------------------------------ Marketing
  {
    id: "mark-channel-breakeven",
    course: "MARK",
    number: 6,
    title: "Channel margins and break-even",
    text:
      "Frogfuel is a new canned energy drink. Retailers will sell it for $2.99 and require a 35% margin on their selling price. " +
      "The distributor that sells to retailers takes a 12% margin on its own selling price. Frogfuel's variable cost is $1.15 a can and its fixed costs for the launch year are $186,000.",
    parts: [
      { label: "a", ask: "What price does Frogfuel (the manufacturer) receive per can? Round to the nearest cent.", answer: 1.71, tol: 0.006, unit: "$", trap: "Margins are on SELLING price at each level: 2.99 x 0.65 x 0.88, not 2.99 / 1.35 / 1.12." },
      { label: "b", ask: "What is Frogfuel's contribution per can? Use the unrounded price.", answer: 0.5603, tol: 0.006, unit: "$" },
      { label: "c", ask: "How many cans must Frogfuel sell to break even? Round up to a whole can.", answer: 331977, tol: 1800, unit: "units", trap: "Round UP. Rounding the price to $1.71 first gives about 332,143, also accepted." },
      { label: "d", ask: "How many cans to earn a $50,000 profit?", answer: 421218, tol: 2300, unit: "units" },
    ],
  },
  {
    id: "mark-clv",
    course: "MARK",
    number: 11,
    title: "Customer lifetime value",
    text:
      "Petal Post is a flower subscription that charges $39 a month with a 62% gross margin. Each month 6% of subscribers cancel. It costs $95 to acquire a subscriber and the firm discounts at 1% a month. " +
      "Use the formula from class: CLV = m x r / (1 + d - r), where m is monthly margin in dollars, r is monthly retention and d is the monthly discount rate.",
    parts: [
      { label: "a", ask: "What is the monthly margin per subscriber in dollars?", answer: 24.18, tol: 0.006, unit: "$" },
      { label: "b", ask: "What is CLV before acquisition cost?", answer: 324.7, tol: 0.06, unit: "$", trap: "r is RETENTION (0.94), not churn (0.06)." },
      { label: "c", ask: "What is CLV net of acquisition cost?", answer: 229.7, tol: 0.06, unit: "$" },
      { label: "d", ask: "How many months does the average subscriber stay?", answer: 16.67, tol: 0.05, unit: "months" },
    ],
  },
  {
    id: "mark-positioning",
    course: "MARK",
    number: 17,
    title: "Segmentation and positioning case",
    text:
      "Case: Ridgeline Bikes makes $1,400 commuter e-bikes sold online. Sales are flat. Research finds two groups of buyers: suburban parents aged 35 to 50 who replace short car trips, " +
      "and urban renters aged 22 to 30 who have no car. The parents care most about safety and cargo space; the renters care most about theft protection and price. " +
      "Ridgeline's ads currently say \"The fastest e-bike under $1,500.\" A competitor, Voltra, owns the \"cheapest\" position at $899.",
    parts: [
      {
        label: "a",
        ask: "Which segmentation bases does the research use? Name at least two and tie each to the case.",
        must: [["demographic"], ["geographic", "behavioral", "psychographic", "benefit"]],
        model: "Demographic (age, parents), geographic (suburban vs urban), and behavioral or benefit sought (replacing car trips, safety and cargo vs theft protection and price).",
      },
      {
        label: "b",
        ask: "Explain why the current positioning statement is weak for both segments.",
        must: [["speed", "fastest", "fast"], ["safety", "cargo", "theft", "price"]],
        mustNot: ["the positioning is strong"],
        model: "Neither segment ranks speed first. Parents want safety and cargo room; renters want theft protection and a low price. \"Fastest\" answers a question nobody in the research asked.",
      },
      {
        label: "c",
        ask: "Recommend ONE target segment and write a positioning statement for it. Explain why competing on price would be a mistake.",
        must: [["parents", "renters"], ["voltra", "$899", "cheapest", "price war", "cannot win on price", "can't win on price"]],
        model: "Target suburban parents: \"For parents replacing short car trips, Ridgeline is the commuter e-bike built to carry kids and groceries safely.\" Voltra already owns cheapest at $899, so a $1,400 bike cannot win on price.",
        trap: "Must pick one segment, not both.",
      },
    ],
  },
  {
    id: "mark-ad-metrics",
    course: "MARK",
    number: 23,
    title: "Digital campaign metrics",
    held: true,
    text:
      "A campus bookstore spent $48,000 on a paid social campaign. It produced 3,200,000 impressions, 41,600 clicks and 1,248 orders. The average order was $86 and the store's gross margin is 40%.",
    parts: [
      { label: "a", ask: "Cost per thousand impressions (CPM).", answer: 15, tol: 0.006, unit: "$" },
      { label: "b", ask: "Click-through rate, as a percent.", answer: 1.3, tol: 0.006, unit: "%" },
      { label: "c", ask: "Conversion rate from click to order, as a percent.", answer: 3, tol: 0.006, unit: "%" },
      { label: "d", ask: "Cost per acquisition.", answer: 38.46, tol: 0.006, unit: "$" },
      { label: "e", ask: "Return on ad spend (revenue divided by spend).", answer: 2.236, tol: 0.006, unit: "ratio" },
      { label: "f", ask: "Profit or loss on the campaign after the cost of goods and the ad spend. Negative for a loss.", answer: -5068.8, tol: 0.06, unit: "$", trap: "ROAS above 1 still loses money at a 40% margin." },
    ],
  },

  // ------------------------------------------------------------------ Business Information Systems
  {
    id: "insc-excel",
    course: "INSC",
    number: 4,
    title: "Spreadsheet formulas",
    text:
      "A worksheet holds 200 sales in rows 2 to 201. Column A is Date, B is Region, C is Rep, D is Product and E is Amount. Write one formula for each part.",
    parts: [
      {
        label: "a",
        ask: "Total Amount for Region \"West\" and Product \"Laptop\".",
        must: [["sumifs("], ["e2:e201"], ["b2:b201"], ["d2:d201"], ["\"west\""], ["\"laptop\""]],
        mustNot: ["sumif(e"],
        model: "=SUMIFS(E2:E201,B2:B201,\"West\",D2:D201,\"Laptop\")",
        trap: "Two conditions needs SUMIFS, with the sum range FIRST.",
      },
      { label: "b", ask: "How many sales were over $5,000?", must: [["countif("], ["e2:e201"], ["\">5000\""]], model: "=COUNTIF(E2:E201,\">5000\")" },
      {
        label: "c",
        ask: "Commission in F2: 8% of Amount when Amount is at least $10,000, 5% when at least $5,000, otherwise 2%.",
        must: [["if("], ["e2>=10000"], ["e2>=5000"], ["0.08", "8%"], ["0.05", "5%"], ["0.02", "2%"]],
        model: "=IF(E2>=10000,E2*0.08,IF(E2>=5000,E2*0.05,E2*0.02))",
        trap: "Test the larger cutoff first, and use >= not >.",
      },
      { label: "d", ask: "What commission does the formula in part c give for a $7,400 sale?", answer: 370, tol: 0.006, unit: "$" },
      { label: "e", ask: "What commission does it give for a sale of exactly $10,000?", answer: 800, tol: 0.006, unit: "$", trap: "\"At least\" includes $10,000: 8%, not 5%." },
    ],
  },
  {
    id: "insc-sql",
    course: "INSC",
    number: 9,
    title: "Relational database design and SQL",
    text:
      "A store keeps two tables. Customers(CustomerID, Name, City). Orders(OrderID, CustomerID, OrderDate, Total). One customer can place many orders.",
    parts: [
      {
        label: "a",
        ask: "Name the primary key of each table and the foreign key that links them.",
        must: [["customerid"], ["orderid"], ["foreign key"]],
        model: "Customers: CustomerID is the primary key. Orders: OrderID is the primary key, and Orders.CustomerID is a foreign key that points to Customers.CustomerID.",
      },
      {
        label: "b",
        ask: "Write a query that lists each Fort Worth customer's name and total spending, highest first.",
        must: [["select"], ["sum("], ["join"], ["group by"], ["order by"], ["desc"], ["'fort worth'"]],
        model: "SELECT c.Name, SUM(o.Total) AS TotalSpent FROM Customers c JOIN Orders o ON o.CustomerID = c.CustomerID WHERE c.City = 'Fort Worth' GROUP BY c.CustomerID, c.Name ORDER BY TotalSpent DESC;",
        trap: "Needs GROUP BY with SUM, and DESC for highest first.",
      },
      {
        label: "c",
        ask: "A classmate suggests adding the customer's City to the Orders table to save a join. Explain the problem.",
        must: [["redundan", "duplicate", "repeated"], ["update anomal", "inconsisten", "out of sync", "normal form", "normaliz"]],
        model: "City depends on the customer, not the order, so it would be repeated on every order. When a customer moves, every old row must change or the data goes out of sync (an update anomaly). It breaks normalization.",
      },
    ],
  },
  {
    id: "insc-bits",
    course: "INSC",
    number: 15,
    title: "Data representation and networks",
    text: "Answer each part. Use 1 GB = 1,000 MB and 1 byte = 8 bits.",
    parts: [
      { label: "a", ask: "Convert binary 10110110 to decimal.", answer: 182, tol: 0, unit: "number" },
      { label: "b", ask: "Convert hexadecimal 2F to decimal.", answer: 47, tol: 0, unit: "number" },
      { label: "c", ask: "How many minutes does a 4.5 GB file take to download on a 60 Mbps connection?", answer: 10, tol: 0.01, unit: "minutes", trap: "Megabits vs megabytes: multiply by 8. Answer in minutes, not seconds." },
      { label: "d", ask: "How many usable host addresses are in an IPv4 /26 subnet?", answer: 62, tol: 0, unit: "number", trap: "64 addresses minus network and broadcast." },
    ],
  },
  {
    id: "insc-project-npv",
    course: "INSC",
    number: 21,
    title: "IT project business case",
    held: true,
    text:
      "A clinic is weighing a new scheduling system. It costs $240,000 today and is expected to save $85,000 at the end of each year for four years. The clinic's discount rate is 8%.",
    parts: [
      { label: "a", ask: "What is the simple payback period in years?", answer: 2.82, tol: 0.006, unit: "years" },
      { label: "b", ask: "What is the net present value?", answer: 41530.78, tol: 30, unit: "$", trap: "Discount each year's saving; do not just subtract $240,000 from $340,000." },
      { label: "c", ask: "What is the simple (undiscounted) return on investment, as a percent?", answer: 41.67, tol: 0.006, unit: "%" },
      {
        label: "d",
        ask: "Should the clinic go ahead on the numbers alone? Say why in one or two sentences.",
        must: [["yes", "go ahead", "accept", "approve"], ["npv", "net present value"], ["positive", "greater than zero", "above zero"]],
        model: "Yes. The NPV is positive (about $41,531), so the savings are worth more than the cost at an 8% discount rate.",
      },
    ],
  },

  // ------------------------------------------------------------------ English Comp 2
  {
    id: "engl-rhetorical",
    course: "ENGL",
    number: 2,
    title: "Rhetorical analysis of a short op-ed",
    text:
      "Read the passage, then answer.\n\n" +
      "\"I have driven a city bus in this town for nineteen years, and I can tell you what the spreadsheet people cannot: when the Route 6 bus stops running at nine, the night-shift nurses at Mercy walk home in the dark. " +
      "The council says cutting late service saves $400,000. It does not say that last year those same buses carried 212,000 late-night riders, most of them going to or from work. " +
      "Every other city that has cut night buses has regretted it. Either we fund Route 6, or we admit we do not care who gets home safe.\"",
    parts: [
      {
        label: "a",
        ask: "State the writer's main claim in your own words.",
        must: [["route 6", "late", "night"], ["keep", "fund", "should not cut", "shouldn't cut", "continue"]],
        model: "The city should keep funding late-night service on Route 6.",
      },
      {
        label: "b",
        ask: "Find one example each of ethos, pathos and logos, and explain how each works.",
        must: [["ethos"], ["nineteen years", "19 years", "bus driver", "driven a city bus"], ["pathos"], ["nurses", "walk home", "dark"], ["logos"], ["212,000", "$400,000", "riders"]],
        model: "Ethos: nineteen years driving a bus makes the writer credible. Pathos: nurses walking home in the dark stirs worry. Logos: 212,000 late-night riders weighed against a $400,000 saving is evidence.",
      },
      {
        label: "c",
        ask: "Identify two logical fallacies in the last two sentences and explain each.",
        must: [["generalization", "generalisation", "overgeneraliz"], ["every other city"], ["false dilemma", "false dichotomy", "either/or", "either-or"]],
        model: "\"Every other city ... has regretted it\" is a hasty (sweeping) generalization with no evidence. \"Either we fund Route 6, or we admit we do not care\" is a false dilemma: it ignores other options, like a smaller late schedule.",
        trap: "Two different fallacies. Not ad hominem, not slippery slope.",
      },
    ],
  },
  {
    id: "engl-source",
    course: "ENGL",
    number: 5,
    title: "Evaluating a source",
    text:
      "You are writing about whether later school start times help high-school students. You find a 2013 blog post titled \"Why Teens Need Sleep\" on the website of a company that sells mattresses. " +
      "It has no named author, cites \"studies\" without links, and ends with a discount code.",
    parts: [
      {
        label: "a",
        ask: "Evaluate this source for a college research paper. Address authority, currency and purpose.",
        must: [["no named author", "no author", "anonymous", "authority"], ["2013", "outdated", "old", "currency"], ["sell", "bias", "commercial", "advertis", "mattress"]],
        mustNot: ["this is a credible source", "this is a reliable source"],
        model: "Weak source. Authority: no named author and no linked studies. Currency: 2013 is old for this research. Purpose: a mattress company profits when readers worry about sleep, so it is biased toward selling.",
      },
      {
        label: "b",
        ask: "Describe a better kind of source for the same claim and where you would find it.",
        must: [["peer-reviewed", "peer reviewed", "journal", "scholarly", "study"], ["library", "database", "google scholar", "jstor", "academic search"]],
        model: "A peer-reviewed study on school start times and student outcomes, found through the library's databases.",
      },
    ],
  },
  {
    id: "engl-thesis",
    course: "ENGL",
    number: 8,
    title: "Revising a thesis",
    text: "A classmate's draft thesis reads: \"Social media has both good and bad effects on college students, and there are many opinions about it.\"",
    parts: [
      {
        label: "a",
        ask: "Explain two specific problems with this thesis.",
        must: [["not arguable", "no position", "no stance", "doesn't take a side", "does not take a side", "no claim", "not debatable"], ["vague", "broad", "general", "not specific"]],
        model: "It takes no position (nobody could disagree that there are good and bad effects), and it is vague: which effects, on which students, and so what?",
      },
      {
        label: "b",
        ask: "Rewrite it as an arguable, specific thesis.",
        must: [["should", "must", "because", "harms", "improves", "causes", "leads to"]],
        mustNot: ["both good and bad", "many opinions"],
        model: "Colleges should teach first-year students to limit social media during study hours, because heavy use during homework is tied to lower grades and worse sleep.",
        trap: "Any clear, arguable, specific claim is right. Do not mark a different topic angle wrong.",
      },
    ],
  },
  {
    id: "engl-counterargument",
    course: "ENGL",
    number: 12,
    title: "Counterargument and rebuttal",
    held: true,
    text:
      "Your paper argues that universities should make first-year composition pass/fail. Write a counterargument paragraph: present the strongest objection fairly, then answer it.",
    parts: [
      {
        label: "a",
        ask: "Write the paragraph (about 120 to 180 words).",
        must: [["critics", "opponents", "some argue", "one objection", "skeptics", "those who disagree"], ["however", "but", "yet", "still", "while this", "although"], ["motivat", "effort", "rigor", "standards", "gpa", "employers", "graduate school"]],
        mustNot: ["anyone who disagrees is", "obviously wrong", "ridiculous"],
        model: "Critics argue that without letter grades students will stop trying, and the worry is fair: grades do push some students to work. However, pass/fail does not mean no standards. A pass can require every draft, a conference and a final portfolio that meets a clear rubric. Students who are freed from protecting a GPA are more willing to take risks in revision, which is how writing improves. The goal of the course is better writers, not a sorted list.",
        trap: "The objection must be stated fairly (no straw man), and the rebuttal must answer THAT objection.",
      },
    ],
  },

  // ------------------------------------------------------------------ Entrepreneurship
  {
    id: "entr-market-size",
    course: "ENTR",
    number: 3,
    title: "TAM, SAM, SOM",
    text:
      "SudsUp is a laundry pickup app for college students. There are 310,000 college students in the Dallas-Fort Worth area, and a student spends about $420 a year on laundry. " +
      "SudsUp will launch on four campuses with 62,000 students in total; 45% of them live in housing without in-unit laundry, which is the only group that buys. The founders believe they can win 6% of that group in year two.",
    parts: [
      { label: "a", ask: "Total addressable market (TAM) in dollars per year.", answer: 130200000, tol: 0.5, unit: "$" },
      { label: "b", ask: "Serviceable available market (SAM) in dollars per year.", answer: 11718000, tol: 0.5, unit: "$", trap: "Only the 45% without in-unit laundry on the four campuses." },
      { label: "c", ask: "Serviceable obtainable market (SOM) in customers.", answer: 1674, tol: 0.5, unit: "units" },
      { label: "d", ask: "SOM in dollars per year.", answer: 703080, tol: 0.5, unit: "$" },
    ],
  },
  {
    id: "entr-unit-economics",
    course: "ENTR",
    number: 7,
    title: "Unit economics",
    text:
      "A meal-prep startup charges $28 a month. Serving a customer costs $11.50 a month. It spends $64 to acquire each customer and loses 8% of customers every month. Ignore discounting.",
    parts: [
      { label: "a", ask: "Contribution margin per customer per month.", answer: 16.5, tol: 0.006, unit: "$" },
      { label: "b", ask: "How many months to pay back the acquisition cost?", answer: 3.88, tol: 0.006, unit: "months" },
      { label: "c", ask: "Customer lifetime value (LTV).", answer: 206.25, tol: 0.006, unit: "$", trap: "Lifetime is 1 / churn = 12.5 months. Use contribution, not price." },
      { label: "d", ask: "LTV to CAC ratio.", answer: 3.22, tol: 0.006, unit: "ratio" },
    ],
  },
  {
    id: "entr-coffee-cart",
    course: "ENTR",
    number: 10,
    title: "Break-even with a step cost",
    text:
      "A campus coffee cart has fixed costs of $3,900 a month. A cup sells for $4.75 and costs $1.40 to make. The cart is open 26 days a month. " +
      "One barista can serve at most 60 cups a day. Selling more than that requires a second barista, who adds $1,800 a month in fixed cost.",
    parts: [
      { label: "a", ask: "Break-even cups per month with one barista. Round up.", answer: 1165, tol: 0.5, unit: "units" },
      { label: "b", ask: "Break-even cups per day with one barista. Round up.", answer: 45, tol: 0.5, unit: "units" },
      { label: "c", ask: "Monthly profit at 58 cups a day.", answer: 1151.8, tol: 0.06, unit: "$" },
      { label: "d", ask: "Monthly profit at 70 cups a day.", answer: 397, tol: 0.06, unit: "$", trap: "70 a day needs the second barista: fixed cost is $5,700. More sales, LESS profit." },
      {
        label: "e",
        ask: "The owner wants to push sales from 58 to 70 cups a day. Is that a good idea? Explain.",
        must: [["no", "not a good idea", "worse", "lower profit", "less profit", "should not", "shouldn't"], ["second barista", "$1,800", "step", "fixed cost"]],
        model: "No. At 70 cups a day the second barista's $1,800 pushes profit down to $397 from $1,151.80. It only pays off well above 70 cups a day.",
      },
    ],
  },
  {
    id: "entr-cap-table",
    course: "ENTR",
    number: 13,
    title: "Seed round dilution",
    held: true,
    text:
      "Two founders each hold 4,000,000 shares. Before the seed round they create a 1,000,000-share option pool. An investor then puts in $750,000 at a $3,000,000 pre-money valuation; the pre-money valuation includes the option pool.",
    parts: [
      { label: "a", ask: "Price per share in the round. Round to four decimals.", answer: 0.3333, tol: 0.0006, unit: "$", trap: "Pre-money shares are 9,000,000 (the pool counts)." },
      { label: "b", ask: "How many new shares does the investor receive?", answer: 2250000, tol: 500, unit: "units" },
      { label: "c", ask: "What percent of the company does the investor own after the round?", answer: 20, tol: 0.006, unit: "%" },
      { label: "d", ask: "What percent does each founder own after the round?", answer: 35.56, tol: 0.006, unit: "%" },
      { label: "e", ask: "What is the post-money valuation?", answer: 3750000, tol: 0.5, unit: "$" },
    ],
  },
];

/** Lowercase, straighten quotes, collapse spaces: how `must` phrases are matched. */
export const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

/** Grade a written answer against a part's key. Spaces inside formulas are ignored ("= SUMIFS( E2:E201" passes). */
export function gradeWritten(part: WrittenPart, said: string): { ok: boolean; missing: string[][]; forbidden: string[] } {
  const a = norm(said);
  const tight = a.replace(/\s+/g, "");
  const has = (p: string) => a.includes(norm(p)) || tight.includes(norm(p).replace(/\s+/g, ""));
  const missing = part.must.filter((any) => !any.some(has));
  const forbidden = (part.mustNot ?? []).filter(has);
  return { ok: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}

/** Pull the numbers out of a spoken or written answer: "$1,151.80", "negative 6,550", "(5,068.80)", "20 percent". */
export function numbersIn(said: string): number[] {
  const out: number[] = [];
  const re = /(negative |minus |-|−|\()?\s*\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\))?/gi;
  for (const m of said.matchAll(re)) {
    const n = Number(m[2].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    const neg = !!m[1] && (m[1].trim() !== "(" || !!m[3]);
    out.push(neg ? -n : n);
  }
  return out;
}

/** A numeric part is right when any number in the answer is within tolerance of the key. For a negative key, a
 *  positive number counts only when the answer says loss / decrease / lower in words. */
export function gradeNumeric(part: NumericPart, said: string): boolean {
  const nums = numbersIn(said);
  const near = (n: number) => Math.abs(n - part.answer) <= part.tol + 1e-9;
  if (nums.some(near)) return true;
  if (part.answer < 0 && /\b(loss|lose|loses|lost|decrease|decreases|lower|lowers|down|reduce|reduces)\b/i.test(said)) return nums.some((n) => near(-n));
  return false;
}
