// "next week" is 14 days on every road: askedDays decides it, so the brief road agrees with the exact one.
// $0: no AI, no network, no screen.
import { describe, expect, it, vi } from "vitest";
import { askedDays } from "../src/renderer/dueWindow";
import { parseRadar } from "../src/renderer/decide";
import { headlessMilo } from "../evals/student/milo";

vi.mock("../src/main/brain", async (orig) => ({ ...(await orig<object>()), classify: async () => ({ kind: "brief" }) }));
vi.mock("../src/main/classData", async (orig) => ({ ...(await orig<object>()), dueRead: async () => ({ items: [] }) }));
vi.mock("../src/main/d2l", async (orig) => ({ ...(await orig<object>()), courses: async () => [] }));

describe("askedDays: next week is 14", () => {
  it.each([
    "what do I have due next week for bio",
    "what's due next week",
    "ok so what's due next week tho",
    "What's Due NEXT WEEK?",
    "next week",
    "can u tell me which homework is due next week",
    "what's due this week and next week",
    "what's due next week and this week",
    "what's due today and next week",
    "not today, next week",
  ])("%s", (said) => expect(askedDays(said)).toBe(14));

  it("a negated next week leaves this week", () => expect(askedDays("not next week, this week")).toBe(7));
});

describe("askedDays: these do not change", () => {
  it.each([
    ["what's due in the next 7 days", 7],
    ["next seven days", 7],
    ["what's due this week", 7],
    ["give me the full week", 7],
    ["what's due next weekend", null],
    ["anything due over the next weekend?", null],
    ["when is the next weekly quiz due", null],
    ["what's due today", 0],
    ["what's due tomorrow", 1],
    ["what's due", null],
  ] as [string, number | null][])("%s -> %s", (said, days) => expect(askedDays(said)).toBe(days));
});

describe("the exact road (parseRadar)", () => {
  it.each([
    ["what do I have due next week for bio", 14],
    ["what's due next week", 14],
    ["what's due this week and next week", 14],
    ["what's due not next week, this week", 7],
    ["what's due this week", 7],
    ["what's due in the next 7 days", 7],
    ["what's due next weekend", Infinity],
  ] as [string, number][])("%s -> %s", (said, days) => expect(parseRadar(said, false)).toEqual({ do: "list", days }));
});

describe("the brief road (the fake student, which shares the app's rule)", () => {
  const listed = async (said: string) => {
    const milo = headlessMilo({ portal: "http://fake.invalid", page: () => { throw new Error("no page on this road"); } });
    const { route } = await milo.turn(said);
    return route.match(/radar:(\w+)$/)?.[1] ?? route;
  };
  it.each([
    ["can u tell me which homework is due next week", "14"],
    ["can u tell me which homework is due next week for bio", "14"],
    ["can u tell me which homework is due this week", "7"],
    ["can u tell me which homework is due", "14"],
  ])("%s -> %s days", async (said, days) => expect(await listed(said)).toBe(days));
});
