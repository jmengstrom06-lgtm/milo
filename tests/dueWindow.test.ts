// "What's due": which window did the student ask for? One rule (src/renderer/dueWindow.ts askedDays) instead of
// four copied keyword lines that disagreed. Proven wrong before: "is lab 4 really due today? can u give me the
// full week list again" gave today only; "list every single thing due, like all of them, not just today" too;
// "what's due in the next 7 days" gave everything (road A) or 14 days (roads B to D).
// $0: no AI, no network, no screen.
import { describe, expect, it, vi } from "vitest";
import { parseRadar } from "../src/renderer/decide";
import { headlessMilo } from "../evals/student/milo";

// Road D (evals/student/milo.ts) with a fake portal: the router says "brief", D2L's due list is empty.
vi.mock("../src/main/brain", async (orig) => ({ ...(await orig<object>()), classify: async () => ({ kind: "brief" }) }));
vi.mock("../src/main/classData", async (orig) => ({ ...(await orig<object>()), dueRead: async () => ({ items: [] }) }));
vi.mock("../src/main/d2l", async (orig) => ({ ...(await orig<object>()), courses: async () => [] }));

// loaded per test, so the road tests below still run and report on their own while the file does not exist
const NEW_FILE = "../src/renderer/dueWindow";
const asked = async (text: string): Promise<0 | 1 | 7 | null> => (await import(/* @vite-ignore */ NEW_FILE)).askedDays(text);

const REAL: [string, 7 | null][] = [
  ["is lab 4 really due today? can u give me the full week list again", 7],
  ["one says today... can u list everything due in the next 7 days", 7],
  ["list every single thing due in the next 7 days", 7],
  ["list every single thing due, like all of them, not just today", null],
];

describe("askedDays: the four real student lines", () => {
  it.each(REAL)("%s -> %s", async (said, days) => expect(await asked(said)).toBe(days));
});

describe("askedDays: a week, or 7 days", () => {
  it.each([
    "what's due this week",
    "whats due this week",
    "what is due this week?",
    "week",
    "the week",
    "full week",
    "give me the full week",
    "whats due for the week",
    "can u show me my week",
    "anything due this week??",
    "what do i have due this week",
    "show me everything for the week pls",
    "what's due in the next 7 days",
    "next 7 days",
    "next seven days",
    "in the next 7 days",
    "within 7 days",
    "the coming 7 days",
    "7 days",
    "seven days",
    "whats due in the next seven days",
    "what's due within seven days",
    "anything due in the coming 7 days",
    "show me the next 7 days of homework",
    "give me 7 days worth of assignments",
    "what do i gotta turn in over the next 7 days",
    "um what's due in like the next 7 days",
    "WHAT'S DUE IN THE NEXT 7 DAYS",
    "What's Due This Week",
    "Seven Days, what's due",
  ])("%s -> 7", async (said) => expect(await asked(said)).toBe(7));

  // (changed on purpose: next week is 14 days on every road, tests/nextWeek.test.ts)
  it.each(["what's due next week", "ok so what's due next week tho"])("%s -> 14", async (said) => expect(await asked(said)).toBe(14));

  it.each([
    "what's due today and the rest of the week",
    "what's due today? actually show me the whole week",
    "is that due tonight? what else is due this week",
    "i know about tomorrow, what about the rest of the week",
    "not just today, the whole week",
    "not today, i mean this week",
    "besides today what's due this week",
    "other than tomorrow what's due in the next 7 days",
    "what's due this week, not just today",
    "quiz is tonight but give me the next seven days",
    "TODAY? no, THIS WEEK",
  ])("a week wins over today and tomorrow: %s -> 7", async (said) => expect(await asked(said)).toBe(7));
});

describe("askedDays: today and tomorrow", () => {
  it.each([
    "what's due today",
    "whats due today",
    "is anything due today",
    "what do i have today",
    "anything i gotta turn in today??",
    "what's due tonight",
    "is there something due tonight",
    "do i have anything due by tonight",
    "today",
    "tonight?",
    "WHAT IS DUE TODAY",
    "yo what's due today lol",
    "what's due today or tomorrow",
    "what's due today and tomorrow",
    "what's due tomorrow and today",
  ])("%s -> 0", async (said) => expect(await asked(said)).toBe(0));

  it.each([
    "what's due tomorrow",
    "due tomorrow",
    "whats due tomorrow",
    "what do i have due tomorrow",
    "anything for tomorrow?",
    "is there anything due tomorrow morning",
    "tomorrow",
    "Tomorrow, what's due",
    "ok and tomorrow?",
  ])("%s -> 1", async (said) => expect(await asked(said)).toBe(1));
});

describe("askedDays: a negated today or tomorrow does not pick the window", () => {
  it.each([
    "not today",
    "what's due, not today",
    "not just today",
    "not only today",
    "it isn't just today right, what else is due",
    "what's due besides today",
    "anything other than today",
    "everything except today",
    "everything except for today",
    "what's due apart from today",
    "what's due aside from today",
    "anything due beyond today",
    "what's due after today",
    "what's due besides just today",
    "what's due not tonight",
    "what's due after tonight",
    "what's due besides tomorrow",
    "what's due after tomorrow",
    "show me stuff, not today or tomorrow",
    "show me stuff, not today/tomorrow",
    "What's Due OTHER THAN Today",
  ])("%s -> null", async (said) => expect(await asked(said)).toBeNull());

  it.each([
    "besides today, what's due tomorrow",
    "not today, what about tomorrow",
    "other than today, anything due tomorrow?",
    "except for today, what do i have tomorrow",
  ])("%s -> 1", async (said) => expect(await asked(said)).toBe(1));

  it("a negated tomorrow leaves today", async () => expect(await asked("what's due today, not tomorrow")).toBe(0));
});

describe("askedDays: no window named", () => {
  it.each([
    "",
    "what's due",
    "whats due",
    "what do i have to do",
    "what's coming up",
    "show me my deadlines",
    "list every single thing due",
    "list all of my assignments",
    "when is lab 4 due",
    "do i have any homework",
    // look-alikes: not the words
    "what's due this weekend",
    "anything due over the weekend?",
    "when is the weekly quiz due",
    "show me my weekly assignments",
    // other numbers of days are not decided by this rule
    "what's due in the next 10 days",
    "what's due in the next 17 days",
  ])("%j -> null", async (said) => expect(await asked(said)).toBeNull());

  it("another number of days is not a week", async () => expect(await asked("what's due in the next 3 days")).not.toBe(7));
  it("weekend and weekly do not beat today", async () => {
    expect(await asked("what's due today before the weekend")).toBe(0);
    expect(await asked("is the weekly quiz due tomorrow")).toBe(1);
  });
});

describe("road A, parseRadar, uses the rule", () => {
  it.each([
    ["what's due in the next 7 days", 7],
    ["what's due in the next seven days", 7],
    ["what is due within 7 days", 7],
    ["what's coming up in the coming 7 days", 7],
    ["what do i have to do in the next 7 days", 7],
    ["anything due in the next 7 days?", 7],
    ["what's due today and this week", 7],
    ["what's due this week, not just today", 7],
    ["what's due, not just today", Infinity],
    ["what's due besides today", Infinity],
    ["what's due after today", Infinity],
    ["what's due besides today, like tomorrow", 1],
    // unchanged
    ["what's due this week", 7],
    ["what's due next week", 14],
    ["what's due today", 0],
    ["what's due tonight", 0],
    ["what's due tomorrow", 1],
    ["what's due", Infinity],
    ["what's due this weekend", Infinity],
  ] as [string, number][])("%s -> %s", (said, days) => expect(parseRadar(said, false)).toEqual({ do: "list", days }));
});

describe("road D, the fake student's brief, uses the rule (14 when no window is named)", () => {
  const listed = async (said: string) => {
    const milo = headlessMilo({ portal: "http://fake.invalid", page: () => { throw new Error("no page on this road"); } });
    const { route } = await milo.turn(said);
    return route.match(/radar:(\w+)$/)?.[1] ?? route;
  };
  it.each([
    [REAL[0][0], "7"],
    [REAL[1][0], "7"],
    [REAL[2][0], "7"],
    [REAL[3][0], "14"],
    // unchanged
    ["can u tell me which homework is due today", "0"],
    ["can u tell me which homework is due tomorrow", "1"],
    ["can u tell me which homework is due this week", "7"],
    ["can u tell me which homework is due", "14"],
  ])("%s -> %s days", async (said, days) => expect(await listed(said)).toBe(days));
});
