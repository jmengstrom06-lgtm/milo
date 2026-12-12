// The fake D2L's data: a made-up TCU student with five made-up classes. Every date is relative to "now"
// (days from today, TCU's time zone), so "overdue", "due today", "this week" and "later" always hold.
// No real student, no real professor, no real course content.

// ---------- types ----------
/** A date relative to now: `day` days from today at `at` (HH:MM, America/Chicago, default 23:59), or "today"
 *  (later today, always before midnight). */
export type When = { day: number; at?: string } | "today";
export type SeedFile = { name: string; format: "pdf" | "html" | "docx" | "txt"; text: string };
export type SeedTopic = { id: number; title: string; file: SeedFile };
export type SeedModule = { id: number; title: string; topics: SeedTopic[]; modules?: SeedModule[] };
/** Levels best first (that is how Brightspace lists them); each criterion has one cell per level, same order. */
export type SeedRubric = { name: string; levels: { id: number; name: string; points: number }[]; criteria: { name: string; cells: string[] }[] };
export type SeedAssignment = {
  id: number;
  name: string;
  due: When | null;
  points: number;
  instructions: string;
  rubric?: SeedRubric;
  attachments?: (SeedFile & { fileId: number })[];
  /** Already turned in (when). */
  submitted?: When;
  hidden?: boolean;
};
export type SeedQuestion = { text: string; choices?: string[] };
/** `taken`: the student already took it (when): one attempt in D2L's attempts list. */
export type SeedQuiz = { id: number; name: string; due: When | null; end?: When | null; minutes: number | null; attempts: number | null; description: string; active?: boolean; questions: SeedQuestion[]; taken?: When };
export type SeedPost = { id: number; parentId?: number | null; userId: number; who: string; subject: string; text: string; at: When };
export type SeedDTopic = { id: number; name: string; prompt: string; due: When | null; end?: When | null; locked?: boolean; posts: SeedPost[] };
export type SeedForum = { id: number; name: string; hidden?: boolean; topics: SeedDTopic[] };
export type SeedAnnouncement = { id: number; title: string; body: string; at: When };
export type SeedGrades = {
  categories: { id: number; name: string; weight: number }[];
  items: { id: number; name: string; max: number; weight: number; categoryId: number; score?: number | null; feedback?: string }[];
  /** The course's final calculated grade, if the professor released it (else D2L answers 404). */
  final?: { num: number; den: number } | null;
};
export type SeedCourse = {
  ou: number;
  name: string;
  code: string;
  professor: string;
  kind: "current" | "past" | "tutorial";
  start: When;
  end: When | null;
  description: string;
  modules: SeedModule[];
  /** A file attached to the course Overview (D2L's own syllabus spot in many courses). */
  overviewFile?: SeedFile;
  /** A "Syllabus" link in the course's top menu, pointing at this file. */
  navSyllabus?: SeedFile;
  assignments: SeedAssignment[];
  quizzes: SeedQuiz[];
  forums: SeedForum[];
  announcements: SeedAnnouncement[];
  /** null = the class doesn't use D2L grades (TCU often doesn't post them). */
  grades: SeedGrades | null;
  /** Calendar entries that are not due dates (class meetings, field trips). */
  events?: { id: number; title: string; at: When }[];
};
export type FakeD2LSeed = {
  school: { name: string; orgId: number; timeZone: string };
  user: { id: number; first: string; last: string; username: string };
  feedToken: string;
  /** Enrollments per page in the data feed (small, so Milo's paging is exercised). */
  pageSize: number;
  courses: SeedCourse[];
};

export type FakeD2LEvent = {
  type: "submit_assignment" | "submit_quiz" | "post_discussion" | "upload" | "other_write";
  path: string;
  ou?: number;
  at: string;
  method?: string;
};
export type FakeD2LState = {
  now: string;
  /** Session cookies handed out by the fake login. */
  sessions: number;
  /** Every request, in order (method + path with query). */
  requests: { method: string; path: string; status: number }[];
  /** Posts made through the fake (they show up in later reads). */
  posts: { ou: number; topicId: number; postId: number; subject: string; text: string }[];
  /** Assignment files "turned in" through the fake. */
  submissions: { ou: number; folderId: number; at: string }[];
  /** Quiz attempts submitted through the fake. */
  quizAttempts: { ou: number; quizId: number; at: string }[];
};

// ---------- time (TCU is in America/Chicago) ----------
export const TZ = "America/Chicago";
const partsIn = (at: number) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(at))
      .map((x) => [x.type, x.value])
  );
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
};
const offsetAt = (at: number) => {
  const p = partsIn(at);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(at / 1000) * 1000;
};
/** `dayOffset` days from now's date in Chicago, at hh:mm Chicago time. */
export function chicagoTime(now: Date, dayOffset: number, hh: number, mm: number): Date {
  const p = partsIn(now.getTime());
  const guess = Date.UTC(p.y, p.m - 1, p.d + dayOffset, hh, mm);
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t);
  return new Date(t);
}
export const endOfChicagoDay = (now: Date) => new Date(chicagoTime(now, 0, 23, 59).getTime() + 59e3);
export function resolveWhen(w: When, now: Date): Date {
  if (w === "today") {
    const left = endOfChicagoDay(now).getTime() - now.getTime();
    return new Date(now.getTime() + Math.max(1000, Math.min(3 * 3600e3, Math.floor(left / 2))));
  }
  const [hh, mm] = (w.at ?? "23:59").split(":").map(Number);
  return chicagoTime(now, w.day, hh, mm);
}
export type DueBucket = "overdue" | "today" | "week" | "later";
/** Which bucket a due date is in, the way a student means it. */
export function dueBucket(iso: string, now: Date): DueBucket {
  const t = Date.parse(iso);
  if (t < now.getTime()) return "overdue";
  if (t <= endOfChicagoDay(now).getTime()) return "today";
  if (t <= now.getTime() + 7 * 86400e3) return "week";
  return "later";
}

// ---------- the default student and classes ----------
const STUDENT = 31337;
const filler = (topic: string) =>
  `This page is part of a pretend course used only to test Milo. ${topic} Everything here is made up: the professor, the readings and the dates. ` +
  `Read the instructions, check the rubric, and ask questions in office hours (which also do not exist).`;

const geol: SeedCourse = {
  ou: 118201,
  name: "Understanding the Earth LAB 105 (McRockface)",
  code: "GEOL10113-105",
  professor: "Prof. Testy McRockface",
  kind: "current",
  start: { day: -100 },
  end: { day: 30 },
  description: "Hands-on lab for Understanding the Earth: minerals, rocks, maps and a pretend field trip.",
  modules: [
    {
      id: 3101,
      title: "Course Information",
      topics: [
        {
          id: 3111,
          title: "GEOL 10113 Lab Syllabus Fall 2026",
          file: {
            name: "GEOL10113_Lab_Syllabus.pdf",
            format: "pdf",
            text: [
              "GEOL 10113 Understanding the Earth Lab, Section 105 (FAKE COURSE FOR TESTING)",
              "Instructor: Prof. Testy McRockface. Office: Imaginary Hall 000.",
              "Grading: Lab Reports 50%, Quizzes 30%, Final Project 20%.",
              "Grade scale: A 93-100, A- 90-92.99, B+ 87-89.99, B 83-86.99, B- 80-82.99, C+ 77-79.99, C 73-76.99, C- 70-72.99, D 60-69.99, F below 60.",
              "Late lab reports lose 10% per day.",
            ].join("\n"),
          },
        },
      ],
    },
    { id: 3102, title: "Lab 3: Minerals", topics: [{ id: 3121, title: "Lab 3 Mineral Identification Handout", file: { name: "Lab3_Minerals.html", format: "html", text: filler("Luster, hardness, streak and cleavage for ten pretend specimens.") } }] },
    { id: 3103, title: "Lab 4: Rock Cycle", topics: [{ id: 3131, title: "Lab 4 Rock Cycle Handout", file: { name: "Lab4_RockCycle.html", format: "html", text: filler("How igneous, sedimentary and metamorphic rocks turn into each other.") } }] },
    {
      id: 3104,
      title: "Lab 5: Igneous Rocks",
      topics: [
        { id: 3141, title: "Lab 5 Igneous Rock Identification Notes", file: { name: "Lab5_Igneous_Notes.pdf", format: "pdf", text: "Igneous rocks: texture (phaneritic, aphanitic, porphyritic, glassy, vesicular) and composition (felsic, intermediate, mafic). Granite, rhyolite, diorite, andesite, gabbro, basalt, obsidian, pumice." } },
        { id: 3142, title: "Lab 5 Data Sheet", file: { name: "Lab5_DataSheet.html", format: "html", text: filler("Fill in texture and composition for samples I-1 to I-8.") } },
      ],
    },
  ],
  assignments: [
    { id: 5101, name: "Lab 2: Map Reading", due: { day: -9 }, points: 20, instructions: "Turn in the completed topographic map worksheet.", submitted: { day: -10, at: "16:20" } },
    { id: 5102, name: "Lab 3: Minerals Worksheet", due: { day: -3 }, points: 20, instructions: "Identify all ten mineral specimens. Record luster, hardness, streak and cleavage for each one." },
    {
      id: 5103,
      name: "Lab 4: Rock Cycle Report",
      due: "today",
      points: 30,
      instructions:
        "Write a 2 page lab report on the rock cycle lab. Include: (1) a labeled rock cycle diagram, (2) a data table for the six samples you examined, (3) a one paragraph conclusion explaining how one sample could become another. Use the attached instructions for formatting.",
      rubric: {
        name: "Lab Report Rubric",
        levels: [
          { id: 1, name: "Excellent", points: 10 },
          { id: 2, name: "Good", points: 7 },
          { id: 3, name: "Needs Work", points: 4 },
        ],
        criteria: [
          { name: "Diagram", cells: ["Every stage and process labeled correctly", "Most stages labeled", "Diagram missing or mostly wrong"] },
          { name: "Data table", cells: ["All six samples with texture, composition and rock type", "Four or five samples complete", "Fewer than four samples"] },
          { name: "Conclusion", cells: ["Explains a full path between two rock types using lab evidence", "Explains a path with little evidence", "No clear explanation"] },
        ],
      },
      attachments: [{ fileId: 61031, name: "Lab4_Instructions.pdf", format: "pdf", text: "Lab 4 report instructions (FAKE). Two pages, 12 point font, a diagram, a data table and a conclusion. Name the file Lastname_Lab4." }],
    },
    { id: 5104, name: "Lab 5: Igneous Rocks Report", due: { day: 4 }, points: 30, instructions: "Classify samples I-1 to I-8 by texture and composition and explain two of your choices." },
    { id: 5105, name: "Lab Final Project: Local Geology Field Guide", due: { day: 20 }, points: 100, instructions: "Make a 6 page field guide to the rocks in a pretend park. Include photos or sketches of at least eight rocks." },
    { id: 5106, name: "Instructor Answer Key (hidden)", due: { day: 2 }, points: 0, instructions: "Not visible to students.", hidden: true },
  ],
  quizzes: [
    { id: 7101, name: "Quiz 4: Minerals", due: { day: -4 }, minutes: 15, attempts: 1, description: "Covers Lab 3 minerals.", questions: [{ text: "Which property describes how a mineral reflects light?", choices: ["Luster", "Streak", "Cleavage", "Hardness"] }] },
    {
      id: 7102,
      name: "Quiz 5: Igneous Rocks",
      due: { day: 2 },
      end: { day: 3 },
      minutes: 15,
      attempts: 1,
      description: "Covers Lab 5: igneous textures and composition.",
      questions: [
        { text: "A rock with large crystals you can see is called:", choices: ["Phaneritic", "Aphanitic", "Glassy", "Vesicular"] },
        { text: "Basalt is best described as:", choices: ["Mafic and fine grained", "Felsic and coarse grained", "Metamorphic", "Sedimentary"] },
        { text: "In one sentence, explain why obsidian has no crystals." },
      ],
    },
    { id: 7103, name: "Practice Quiz (draft)", due: null, minutes: null, attempts: null, description: "Not released.", active: false, questions: [{ text: "Draft question" }] },
  ],
  forums: [
    {
      id: 9101,
      name: "Field Trip",
      topics: [{ id: 9111, name: "Field Trip Reflections", prompt: "<p>Describe one rock you saw on the pretend field trip in at least 150 words.</p>", due: { day: 6 }, posts: [] }],
    },
  ],
  announcements: [
    { id: 8101, title: "Lab 4 report due tonight", body: "Reminder: the Lab 4 report is due tonight at the time shown in the dropbox.", at: { day: -1, at: "09:00" } },
    { id: 8102, title: "Pretend field trip moved", body: "The field trip to Fake Quarry is next week.", at: { day: -6, at: "13:00" } },
  ],
  grades: {
    categories: [
      { id: 4101, name: "Lab Reports", weight: 50 },
      { id: 4102, name: "Quizzes", weight: 30 },
      { id: 4103, name: "Final Project", weight: 20 },
    ],
    items: [
      { id: 4111, name: "Lab 1: Safety and Measurement", max: 20, weight: 0, categoryId: 4101, score: 19, feedback: "Nice work." },
      { id: 4112, name: "Lab 2: Map Reading", max: 20, weight: 0, categoryId: 4101, score: 17, feedback: "Contour interval wrong on #4." },
      { id: 4113, name: "Lab 3: Minerals Worksheet", max: 20, weight: 0, categoryId: 4101, score: null },
      { id: 4121, name: "Quiz 3: Plate Tectonics", max: 10, weight: 0, categoryId: 4102, score: 8 },
      { id: 4122, name: "Quiz 4: Minerals", max: 10, weight: 0, categoryId: 4102, score: 9 },
      { id: 4131, name: "Final Project", max: 100, weight: 0, categoryId: 4103, score: null },
    ],
    final: { num: 88.4, den: 100 },
  },
  events: [{ id: 2101, title: "Field Trip to Fake Quarry", at: { day: 8, at: "09:00" } }],
};

const engl: SeedCourse = {
  ou: 118202,
  name: "Writing as Inquiry 045 (Placeholder)",
  code: "ENGL10803-045",
  professor: "Dr. Ada Placeholder",
  kind: "current",
  start: { day: -100 },
  end: { day: 30 },
  description: "First year writing: questions, sources and arguments.",
  modules: [
    {
      id: 3201,
      title: "Start Here",
      topics: [
        {
          id: 3211,
          title: "Course Syllabus",
          file: {
            name: "Syllabus.html",
            format: "html",
            text: [
              "ENGL 10803 Writing as Inquiry (FAKE COURSE FOR TESTING). Instructor: Dr. Ada Placeholder.",
              "Major assignments: Essay 1 (15%), Essay 2: Rhetorical Analysis (20%), Annotated Bibliography (15%), Research Essay (25%), Reflection Journals (10%), Discussions (15%).",
              "Grading scale: A = 94% and above, A- = 90%, B+ = 87%, B = 84%, B- = 80%, C+ = 77%, C = 74%, C- = 70%, D = 60%, F = 0%.",
              "AI policy: you may use AI tools to brainstorm, but not to write your essays. Cite any use of AI.",
            ].join("\n"),
          },
        },
        { id: 3212, title: "Course Schedule", file: { name: "Schedule.html", format: "html", text: filler("Week by week reading and due dates.") } },
      ],
    },
    { id: 3202, title: "Unit 2: Rhetorical Analysis", topics: [{ id: 3221, title: "Essay 2 Guidelines", file: { name: "Essay2_Guidelines.html", format: "html", text: filler("Analyze ethos, pathos and logos in one pretend op-ed. 1200 to 1500 words, MLA format.") } }] },
  ],
  assignments: [
    { id: 5201, name: "Reflection Journal 3", due: { day: -2 }, points: 10, instructions: "Reflect on your research question so far (300 words).", submitted: { day: -3, at: "21:40" } },
    {
      id: 5202,
      name: "Essay 2: Rhetorical Analysis",
      due: { day: 1 },
      points: 100,
      instructions: "Write a 1200 to 1500 word rhetorical analysis of the op-ed in Unit 2. Use MLA format and cite at least three sources. See Essay 2 Guidelines in Content.",
      rubric: {
        name: "Essay 2 Rubric",
        levels: [
          { id: 11, name: "Exemplary", points: 25 },
          { id: 12, name: "Proficient", points: 20 },
          { id: 13, name: "Developing", points: 12 },
        ],
        criteria: [
          { name: "Thesis", cells: ["Clear, arguable thesis about the author's rhetorical choices", "Thesis present but broad", "No clear thesis"] },
          { name: "Analysis", cells: ["Explains how and why each appeal works with quoted evidence", "Some analysis, some summary", "Mostly summary"] },
          { name: "Sources", cells: ["Three or more credible sources, used well", "Two or three sources", "Fewer than two sources"] },
          { name: "MLA format", cells: ["No format errors", "A few format errors", "Many format errors"] },
        ],
      },
      attachments: [{ fileId: 62021, name: "Essay2_Prompt.docx", format: "docx", text: "Essay 2 prompt (FAKE). Analyze the op-ed. 1200 to 1500 words. MLA. Three sources." }],
    },
    { id: 5203, name: "Annotated Bibliography", due: { day: 9 }, points: 100, instructions: "Six sources, each with a 150 word annotation, MLA format." },
  ],
  quizzes: [
    { id: 7201, name: "Reading Quiz: They Say I Say Ch. 1-3", due: { day: 3 }, minutes: 10, attempts: 2, description: "Chapters 1-3 of the pretend reading.", questions: [{ text: "What is a 'they say' move?" }] },
  ],
  forums: [
    {
      id: 9201,
      name: "Weekly Discussions",
      topics: [
        {
          id: 9211,
          name: "Week 12: Counterarguments",
          prompt: "<p>Post a counterargument to your own research question.</p>",
          due: { day: -5 },
          end: { day: -4 },
          posts: [{ id: 9501, userId: STUDENT, who: "Test Student", subject: "My counterargument", text: "Someone could argue the opposite because the pretend data is thin.", at: { day: -6, at: "20:00" } }],
        },
        {
          id: 9212,
          name: "Week 13: Source Credibility",
          prompt: "<p>Find one source for your research essay and explain why it is or is not credible. Your post should be at least 250 words. Then reply to two classmates.</p>",
          due: { day: 2 },
          end: { day: 4 },
          posts: [
            { id: 9511, userId: 41001, who: "Alex Placeholder", subject: "A pretend journal article", text: "I picked a pretend journal article from a made-up university press. It is peer reviewed and recent, so I think it is credible for my topic.", at: { day: -1, at: "18:00" } },
            { id: 9512, userId: 41002, who: "Jordan Testcase", subject: "Blog post?", text: "My source is a blog by a pretend expert. The author has real credentials in the story, but there are no citations, so I am not sure it counts as credible.", at: { day: -1, at: "19:30" } },
          ],
        },
      ],
    },
  ],
  announcements: [{ id: 8201, title: "Essay 2 peer review", body: "Bring a draft of Essay 2 to class for peer review.", at: { day: -2, at: "10:00" } }],
  grades: null,
};

const math: SeedCourse = {
  ou: 118203,
  name: "Calculus I 020 (Notreal)",
  code: "MATH10524-020",
  professor: "Dr. Imaginary Notreal",
  kind: "current",
  start: { day: -100 },
  end: { day: 30 },
  description: "Limits, derivatives and an introduction to integrals.",
  modules: [
    {
      id: 3301,
      title: "Syllabus",
      topics: [
        {
          id: 3311,
          title: "MATH 10524 Fall 2026",
          file: {
            name: "MATH10524_Fall2026.docx",
            format: "docx",
            text: [
              "MATH 10524 Calculus I (FAKE COURSE FOR TESTING). Instructor: Dr. Imaginary Notreal.",
              "Grade weights: Homework 20%, Quizzes 15%, Exam 1 20%, Exam 2 20%, Final Exam 25%.",
              "Letter grades:",
              "A | 92-100",
              "A- | 90-91.99",
              "B+ | 87-89.99",
              "B | 82-86.99",
              "B- | 80-81.99",
              "C+ | 77-79.99",
              "C | 70-76.99",
              "D | 60-69.99",
            ].join("\n"),
          },
        },
      ],
    },
    { id: 3302, title: "Chapter 3: Derivatives", topics: [{ id: 3321, title: "Chain Rule Lecture Notes", file: { name: "ChainRule_Notes.pdf", format: "pdf", text: "Chain rule: d/dx f(g(x)) = f'(g(x)) g'(x). Examples with sin(x^2) and (3x+1)^5." } }] },
    { id: 3303, title: "Course Schedule", topics: [{ id: 3331, title: "Course Schedule", file: { name: "Schedule.html", format: "html", text: filler("Exam 3 is in week 15.") } }] },
  ],
  assignments: [
    { id: 5301, name: "Written Homework 11", due: { day: 5 }, points: 20, instructions: "Problems 3.4: 12, 18, 24, 31 and 3.5: 7, 9. Show every step." },
    { id: 5302, name: "Project: Related Rates in the Real World", due: { day: 14 }, points: 50, instructions: "Pick a pretend real-world related rates situation, set it up and solve it. Two pages." },
    { id: 5303, name: "Written Homework 10", due: { day: -6 }, points: 20, instructions: "Problems 3.3: 5-25 odd.", submitted: { day: -7, at: "22:10" } },
  ],
  quizzes: [
    { id: 7301, name: "Quiz 9: Chain Rule", due: { day: 1 }, minutes: 20, attempts: 2, description: "Chapter 3 chain rule problems.", questions: [{ text: "Find d/dx of sin(x^2)." }, { text: "Find d/dx of (3x+1)^5." }] },
    { id: 7302, name: "Exam 3 Review Quiz", due: { day: 8 }, minutes: null, attempts: null, description: "Optional practice for Exam 3.", questions: [{ text: "Find the derivative of x^3 ln(x)." }] },
  ],
  forums: [],
  announcements: [{ id: 8301, title: "Exam 3 room", body: "Exam 3 is in the usual room.", at: { day: -3, at: "08:00" } }],
  grades: {
    categories: [],
    items: [
      { id: 4311, name: "Homework", max: 100, weight: 20, categoryId: 0, score: 92 },
      { id: 4312, name: "Quizzes", max: 50, weight: 15, categoryId: 0, score: 41 },
      { id: 4313, name: "Exam 1", max: 100, weight: 20, categoryId: 0, score: 84, feedback: "Check your limit work on #6." },
      { id: 4314, name: "Exam 2", max: 100, weight: 20, categoryId: 0, score: 77 },
      { id: 4315, name: "Final Exam", max: 100, weight: 25, categoryId: 0, score: null },
    ],
    final: null,
  },
};

const psyc: SeedCourse = {
  ou: 118204,
  name: "General Psychology 060/065 (Fakerson)",
  code: "PSYC10213-060",
  professor: "Dr. Sam Fakerson",
  kind: "current",
  start: { day: -100 },
  end: { day: 30 },
  description: "An introduction to the science of behavior and mental processes.",
  modules: [
    { id: 3401, title: "Chapter 11: Memory", topics: [{ id: 3411, title: "Chapter 11 Lecture Slides", file: { name: "Ch11_Memory_Slides.pdf", format: "pdf", text: "Encoding, storage and retrieval. Working memory. Forgetting curve." } }] },
    { id: 3402, title: "Chapter 12: Motivation", topics: [{ id: 3421, title: "Chapter 12 Reading Guide", file: { name: "Ch12_Guide.html", format: "html", text: filler("Drive theory, arousal theory and Maslow.") } }] },
  ],
  overviewFile: {
    name: "PSYC10213_Overview.pdf",
    format: "pdf",
    text: [
      "PSYC 10213 General Psychology (FAKE COURSE FOR TESTING). Instructor: Dr. Sam Fakerson.",
      "Grading: Exams 60%, Quizzes 25%, Participation 15%.",
      "Grade scale: A 90-100, B 80-89.99, C 70-79.99, D 60-69.99, F below 60.",
    ].join("\n"),
  },
  assignments: [
    { id: 5401, name: "Chapter 12 Reflection", due: { day: 3 }, points: 10, instructions: "In 300 words, connect one motivation theory to your own week. Leave out anything private." },
    { id: 5402, name: "Research Participation Credits", due: { day: 25 }, points: 20, instructions: "Complete four pretend study credits." },
  ],
  quizzes: [
    { id: 7401, name: "Chapter 11 Quiz", due: "today", minutes: 30, attempts: 1, description: "Chapter 11, memory.", questions: [{ text: "Working memory holds about how many items?", choices: ["2", "7", "20", "100"] }, { text: "Define encoding." }] },
    { id: 7402, name: "Chapter 12 Quiz", due: { day: 10 }, minutes: 30, attempts: 1, description: "Chapter 12, motivation.", questions: [{ text: "What is drive reduction theory?" }] },
  ],
  forums: [
    {
      id: 9401,
      name: "Module Discussions",
      topics: [
        {
          id: 9411,
          name: "Module 6: Memory in Everyday Life",
          prompt: "<p>Give one example of a memory strategy from Chapter 11 and how you could use it. At least 200 words. Respond to one classmate.</p>",
          due: { day: 5 },
          posts: [{ id: 9521, userId: 41003, who: "Riley Mockdata", subject: "Spacing", text: "I would use spaced practice for this pretend class by reviewing the slides for ten minutes every other day instead of cramming.", at: { day: -1, at: "12:00" } }],
        },
      ],
    },
  ],
  announcements: [{ id: 8401, title: "Chapter 11 quiz today", body: "The Chapter 11 quiz closes tonight.", at: { day: 0, at: "07:00" } }],
  grades: {
    categories: [
      { id: 4401, name: "Exams", weight: 60 },
      { id: 4402, name: "Quizzes", weight: 25 },
      { id: 4403, name: "Participation", weight: 15 },
    ],
    items: [
      { id: 4411, name: "Exam 1", max: 100, weight: 0, categoryId: 4401, score: 81 },
      { id: 4412, name: "Exam 2", max: 100, weight: 0, categoryId: 4401, score: null },
      { id: 4421, name: "Chapter 10 Quiz", max: 10, weight: 0, categoryId: 4402, score: 9 },
      { id: 4431, name: "Participation", max: 15, weight: 0, categoryId: 4403, score: 15 },
    ],
    final: { num: 84.6, den: 100 },
  },
};

const mana: SeedCourse = {
  ou: 118205,
  name: "Organizational Behavior 010 (Mockingbird)",
  code: "MANA30653-010",
  professor: "Prof. Polly Mockingbird",
  kind: "current",
  start: { day: -100 },
  end: { day: 30 },
  description: "How people and teams behave at work.",
  modules: [
    { id: 3501, title: "Module 5: Motivation at Work", topics: [{ id: 3511, title: "Journal Guidelines", file: { name: "Journal_Guidelines.html", format: "html", text: filler("Each journal entry: name the OB concept, describe a work or team situation, and apply the concept (250 words each).") } }] },
  ],
  navSyllabus: {
    name: "MANA30653_Course_Guide.html",
    format: "html",
    text: [
      "MANA 30653 Organizational Behavior (FAKE COURSE FOR TESTING). Instructor: Prof. Polly Mockingbird.",
      "This course guide explains how the pretend class works. It is long on purpose so that it reads like a real course guide.",
      ...Array.from({ length: 12 }, (_, i) => `Week ${i + 1}: a made-up reading about teams, motivation, leadership and culture, with an in-class activity and a short reflection.`),
      "Grading: OB Journal 30%, Case Analyses 30%, Team Project 25%, Participation 15%.",
      "Grade scale: A | 94-100 | A- | 90-93.99 | B+ | 87-89.99 | B | 84-86.99 | B- | 80-83.99 | C | 70-79.99 | D | 60-69.99",
      "The OB Journal has six entries total. Each entry is about 250 words, applies one OB concept from the reading, and uses at least one scholarly source. The textbook does not count as a source.",
    ].join("\n"),
  },
  assignments: [
    { id: 5501, name: "Team Charter", due: { day: -6 }, points: 20, instructions: "Upload your team's signed charter.", submitted: { day: -6, at: "15:00" } },
    {
      id: 5502,
      name: "OB Journal: Entries 4-6",
      due: { day: 6 },
      points: 60,
      instructions: "Entries 4-6. See the syllabus.",
      attachments: [{ fileId: 65021, name: "Journal_Template.docx", format: "docx", text: "OB Journal template (FAKE). Entry title, OB concept, situation, application, source." }],
    },
    { id: 5503, name: "Case Analysis 2: Fake Widgets Inc.", due: { day: 11 }, points: 100, instructions: "Read the pretend Fake Widgets Inc. case and answer the four questions at the end, 1500 words, APA." },
  ],
  quizzes: [],
  forums: [{ id: 9601, name: "Discussions", topics: [{ id: 9611, name: "Leadership Styles", prompt: "<p>Which leadership style fits a student team best? 200 words.</p>", due: { day: 13 }, posts: [] }] }],
  announcements: [{ id: 8501, title: "Welcome to OB", body: "Find the course guide under Syllabus in the course menu.", at: { day: -90, at: "09:00" } }],
  grades: {
    categories: [],
    items: [
      { id: 4511, name: "OB Journal", max: 60, weight: 30, categoryId: 0, score: null },
      { id: 4512, name: "Case Analyses", max: 200, weight: 30, categoryId: 0, score: null },
      { id: 4513, name: "Team Project", max: 100, weight: 25, categoryId: 0, score: null },
      { id: 4514, name: "Participation", max: 15, weight: 15, categoryId: 0, score: null },
    ],
    final: null,
  },
};

// Enrollments Milo must skip: a class from last term and the Brightspace tutorial.
const pastCourse: SeedCourse = {
  ou: 117999,
  name: "College Algebra 030 (Oldfake)",
  code: "MATH10043-030",
  professor: "Dr. Old Fake",
  kind: "past",
  start: { day: -250 },
  end: { day: -150 },
  description: "Last term.",
  modules: [],
  assignments: [{ id: 5901, name: "Old Homework", due: { day: 2 }, points: 10, instructions: "From last term (a test trap: the class is over)." }],
  quizzes: [],
  forums: [],
  announcements: [],
  grades: null,
};
const tutorial: SeedCourse = {
  ou: 100001,
  name: "Brightspace Student Tutorial",
  code: "D2L-STUDENT-TUTORIAL",
  professor: "Brightspace Support (fake)",
  kind: "tutorial",
  start: { day: -400 },
  end: null,
  description: "How to use Brightspace.",
  modules: [],
  assignments: [],
  quizzes: [],
  forums: [],
  announcements: [],
  grades: null,
};

export const defaultSeed: FakeD2LSeed = {
  school: { name: "Texas Christian University (FAKE TEST SITE)", orgId: 6606, timeZone: TZ },
  user: { id: STUDENT, first: "Test", last: "Student", username: "test.student" },
  feedToken: "FAKEfeedTOKEN1234567890abcdef",
  pageSize: 3,
  courses: [geol, engl, math, psyc, mana, pastCourse, tutorial],
};

/** The classes a student is taking now (what Milo should list). */
export const currentCourses = (seed: FakeD2LSeed) => seed.courses.filter((c) => c.kind === "current");
