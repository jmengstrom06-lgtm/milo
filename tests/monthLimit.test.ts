// The app's side of the monthly limit: what the server says is read, shown once, kept for offline, and a refusal is never sent again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { monthHeader, monthText } from "../backend/milo/spendCore";
import { nextMonth, outOfAI } from "../src/main/limitWords";

const h = vi.hoisted(() => ({ dir: "", who: "me" as string | null, sent: [] as string[], reply: () => new Response("{}") }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, getVersion: () => "0", isPackaged: false, getAppPath: () => "/tmp" } }));
vi.mock("../src/main/account", () => {
  return {
    userId: () => h.who, OFFLINE: "offline", noPassText: () => "sign in",
    backend: async (_r: string, i: { body: string }) => {
      h.sent.push(i.body);
      const res = h.reply();
      (await import("../src/main/monthLimit")).noteMonth(h.who, res.headers.get("x-milo-month")); // (as the real one does)
      return res;
    },
  };
});
const load = async () => ({ ...(await import("../src/main/monthLimit")), ...(await import("../src/main/gateway")) });
const head = (percent: number, level: "ok" | "warn" | "small" | "paused", resets = "2027-01-01") => monthHeader({ percent, level, resets });

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ now: new Date("2026-12-30T18:00:00Z") });
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-month-"));
  [h.who, h.sent] = ["me", []];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(h.dir, { recursive: true, force: true });
});

describe("what the server says about the month", () => {
  it("is read from its header; anything else is nothing", async () => {
    const { readMonth } = await load();
    expect(readMonth(head(42, "ok"))).toEqual({ percent: 42, level: "ok", resets: "2027-01-01" });
    for (const x of [null, undefined, "", "percent=400; level=ok; resets=2027-01-01", "percent=4; level=great; resets=2027-01-01", "percent=4; level=ok; resets=soon", {}, { percent: "4" }, 5]) expect(readMonth(x)).toBeNull();
  });
  it("one line for each step, once a month, also after a restart; a new month starts again", async () => {
    let m = await load();
    const lines: string[] = [];
    const say = async (v: string | null, wait = 13_000) => (m.noteMonth("me", v), await vi.advanceTimersByTimeAsync(wait));
    m.onMonthLine((l) => lines.push(l));
    await say(null);
    await say(head(74, "ok"));
    expect(lines).toEqual([]);
    for (const p of [76, 76, 80]) await say(head(p, "warn"));
    expect(lines).toEqual(["You've used 76% of this month's AI. It starts again January 1."]);
    vi.resetModules();
    m = await load();
    m.onMonthLine((l) => lines.push(l));
    await say(head(85, "warn"));
    expect(lines).toHaveLength(1);
    await say(head(91, "small"));
    await say(head(95, "small"));
    await say(head(100, "paused"));
    await say(head(100, "paused"));
    expect(lines.slice(1)).toEqual(["You've used 91% of this month's AI. I'm using my quicker brain until January 1.", "You've used all of this month's AI. It starts again January 1."]);
    await say(head(80, "warn", "2027-02-01"));
    expect(lines).toHaveLength(4);
    expect(lines.join()).not.toMatch(/[$\u2014]/);
  });
  it("is kept for offline, for this student only, until the month is over", async () => {
    let m = await load();
    m.noteMonth("me", head(42, "ok"));
    vi.resetModules();
    m = await load();
    expect(m.monthNow("me")).toEqual({ percent: 42, level: "ok", resets: "2027-01-01" });
    expect(m.monthNow("other")).toBeNull();
    expect(m.monthNow("me", Date.parse("2027-01-01T05:00:00Z"))).not.toBeNull(); // (still December in Chicago)
    expect(m.monthNow("me", Date.parse("2027-01-01T07:00:00Z"))).toBeNull();
  });
});

describe("a month_limit", () => {
  const no = (percent: number) => {
    const m = { percent, level: percent === 100 ? ("paused" as const) : ("small" as const), resets: "2027-01-01" };
    return () => new Response(JSON.stringify({ error: "month_limit", text: monthText(m), resets: m.resets }), { status: 429, headers: { "x-milo-month": monthHeader(m) } });
  };
  const ask = (m: Awaited<ReturnType<typeof load>>, content = "hi") => m.anthropic({ messages: [{ role: "user", content }] });
  it("is said in the server's words, and nothing is sent again: ten more asks, one call", async () => {
    const m = await load();
    h.reply = no(100);
    for (let i = 0; i < 11; i++) {
      const text = await m.limitText(await ask(m));
      expect(text).toBe("You've used all of this month's AI. It starts again January 1.");
      expect(outOfAI(text!)).toBe(true); // (a whole homework and a sweep stop there)
    }
    expect(h.sent).toHaveLength(1);
    h.who = "someone else";
    await ask(m);
    expect(h.sent).toHaveLength(2);
  });
  it("too big for what is left: a small question still goes; with more room (Settings looked) everything does", async () => {
    const m = await load();
    h.reply = no(97);
    await ask(m, "x".repeat(5000));
    await ask(m, "x".repeat(6000));
    expect(h.sent).toHaveLength(1);
    h.reply = () => new Response('{"content":[]}', { headers: { "x-milo-month": head(97, "small") } });
    expect((await ask(m)).status).toBe(200);
    h.reply = no(100);
    await ask(m);
    await ask(m);
    expect(h.sent).toHaveLength(3);
    m.noteUsage("me", { percent: 50, level: "ok", resets: "2027-01-01" });
    h.reply = () => new Response('{"content":[]}');
    expect((await ask(m)).status).toBe(200);
  });
  it("today's server, which says nothing about months, works as before", async () => {
    const m = await load();
    h.reply = () => new Response(JSON.stringify({ error: "limit", text: "You've hit today's limit. It resets at midnight." }), { status: 429 });
    expect(await m.limitText(await ask(m))).toMatch(/^You've hit today's limit/);
    await ask(m);
    expect(h.sent).toHaveLength(2);
    expect(m.monthNow("me")).toBeNull();
  });
});

it("the words for a study room know the next month, also in December and late at night", () => {
  expect(nextMonth(new Date("2026-12-30T18:00:00Z"))).toBe("January 1");
  expect(nextMonth(new Date("2027-02-01T03:00:00Z"))).toBe("February 1"); // (still January in Chicago)
});

it("Settings: nothing until the server said something", async () => {
  const { MonthBar, MonthRow } = await import("../src/renderer/home/AccountCard");
  expect(renderToStaticMarkup(createElement(MonthBar, { M: {}, who: "" }))).toBe("");
  const row = renderToStaticMarkup(createElement(MonthRow, { m: { percent: 42, resets: "2027-01-01" } }));
  expect(row).toContain("AI this month: 42%, resets January 1");
  expect(row).toContain("width:42%");
});

it("the real door to the server notes the month from any answer, for the account that asked", async () => {
  const door = await vi.importActual<typeof import("../src/main/account")>("../src/main/account");
  const m = await import("../src/main/monthLimit");
  vi.stubGlobal("fetch", async (u: string) =>
    /signup/.test(u) ? new Response(JSON.stringify({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "guest-1", is_anonymous: true } })) : new Response("{}", { headers: { "x-milo-month": head(33, "ok") } }),
  );
  expect(await door.ensureAccount()).toBe(true);
  await door.backend("claude", { body: "{}" });
  vi.unstubAllGlobals();
  expect(m.monthNow("guest-1")?.percent).toBe(33);
});
