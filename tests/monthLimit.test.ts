// The app's side of the monthly limit: what the server says is read, shown once, kept for offline, and a refusal is never sent again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { monthHeader, monthText } from "../backend/milo/spendCore";
import { nextMonth, outOfAI } from "../src/main/limitWords";

const h = vi.hoisted(() => ({ dir: "", who: "me" as string | null, sent: [] as string[], labels: [] as unknown[], reply: () => new Response("{}") }));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, getVersion: () => "0", isPackaged: false, getAppPath: () => "/tmp" } }));
vi.mock("../src/main/account", () => {
  return {
    userId: () => h.who, OFFLINE: "offline", noPassText: () => "sign in",
    backend: async (_r: string, i: { body: string; what?: string }) => {
      h.sent.push(i.body), h.labels.push(i.what);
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

it("the label of a call goes next to the body, never in it (an older server would send it on, and the AI refuses it)", async () => {
  const m = await load();
  h.labels = [];
  h.reply = () => new Response('{"content":[]}');
  await m.anthropic({ what: "homework", messages: [{ role: "user", content: "hi" }] });
  await m.anthropic({ messages: [{ role: "user", content: "hi" }] });
  expect(h.labels).toEqual(["homework", "other"]);
  expect(Object.keys(JSON.parse(h.sent[0]))).toEqual(["model", "messages"]);
  expect(h.sent[0]).toBe(h.sent[1]);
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
  it("too big for what is left: only that very ask is not sent again, longer and shorter ones go; with more room (Settings looked) everything does", async () => {
    const m = await load();
    h.reply = no(97);
    const a = await ask(m, "x".repeat(50));
    expect((await ask(m, "x".repeat(50))).status).toBe(429);
    expect(await m.limitText(a)).toBe("There isn't enough left of this month's AI for that. It starts again January 1.");
    expect(h.sent).toHaveLength(1);
    h.reply = () => new Response('{"content":[]}', { headers: { "x-milo-month": head(97, "small") } });
    expect((await ask(m, "x".repeat(6000))).status).toBe(200);
    h.sent.pop();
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
  it("with everyday questions left, only the very request that was refused is held back; with none left, everything", async () => {
    const m = await load();
    const refuse = (everyday: "on" | "day") => () => {
      const month = { percent: 100, level: "paused" as const, resets: "2027-01-01", everyday };
      return new Response(JSON.stringify({ error: "month_limit", text: monthText(month), resets: month.resets, everyday }), { status: 429, headers: { "x-milo-month": monthHeader(month) } });
    };
    h.reply = refuse("on");
    for (let i = 0; i < 3; i++) expect(await m.limitText(await ask(m, "a photo"))).toBe("You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again January 1.");
    expect(h.sent).toHaveLength(1);
    h.reply = () => new Response('{"content":[]}', { headers: { "x-milo-month": head(100, "paused") } });
    expect((await ask(m, "a quick one")).status).toBe(200);
    expect(h.sent).toHaveLength(2);
    h.reply = refuse("day");
    await ask(m, "x");
    await ask(m, "y");
    expect(h.sent).toHaveLength(3);
    m.noteUsage("me", { percent: 100, level: "paused", resets: "2027-01-01", everyday: "on" }); // (a new day)
    h.reply = () => new Response('{"content":[]}');
    expect((await ask(m, "y")).status).toBe(200);
  });
  it("the line at 100% says what still works, is kept for offline, and is always known as a limit", async () => {
    let m = await load();
    const lines: string[] = [];
    m.onMonthLine((l) => lines.push(l));
    m.noteMonth("me", head(100, "paused"), "on");
    await vi.advanceTimersByTimeAsync(13_000);
    expect(lines).toEqual(["You've used this month's AI for big jobs. Quick questions still work. Photos, look-ups and big jobs start again January 1."]);
    vi.resetModules();
    m = await load();
    expect(m.monthNow("me")).toEqual({ percent: 100, level: "paused", resets: "2027-01-01", everyday: "on" });
    m.noteMonth("me", head(100, "paused"), "day");
    expect(m.monthLine(m.monthNow("me")!)).toMatch(/today's quick questions too\. Quick questions start again at \d/);
    m.noteMonth("me", head(100, "paused"), "nonsense");
    expect(m.monthLine(m.monthNow("me")!)).toBe("You've used all of this month's AI. It starts again January 1.");
    for (const everyday of ["on", "day", "out", "none"] as const) expect(outOfAI(m.monthLine({ percent: 100, level: "paused", resets: "2027-01-01", everyday }))).toBe(true);
  });
  it("busy (his other calls hold the rest): waits as long as the server says, then the same call runs; Stop ends the wait", async () => {
    const m = await load();
    const busy = () => new Response('{"error":"busy","text":"I\'m doing a lot at once. Give me a second."}', { status: 429, headers: { "retry-after": "3" } });
    h.reply = () => (h.sent.length < 3 ? busy() : new Response('{"content":[]}'));
    const r = ask(m);
    await vi.advanceTimersByTimeAsync(2900);
    expect(h.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await r).status).toBe(200);
    expect(new Set(h.sent).size).toBe(1);
    expect(h.sent).toHaveLength(3);
    h.reply = busy;
    const stop = new AbortController(), s = m.anthropic({ messages: [{ role: "user", content: "x" }] }, stop.signal).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(1000);
    stop.abort();
    expect(await s).toBe("Stopped.");
    const late = ask(m); // never free: it is said after its own time
    await vi.advanceTimersByTimeAsync(150_000);
    expect(await m.limitText(await late)).toMatch(/Give me a second/);
    // the AI service's own "too many requests" is not this
    h.sent = [];
    h.reply = () => new Response('{"error":{"type":"rate_limit_error"}}', { status: 429, headers: { "retry-after": "3" } });
    expect((await ask(m)).status).toBe(429);
    expect(h.sent).toHaveLength(1);
  });
  it("a paper's part waits as long as it may take itself, so a third wave still runs", async () => {
    const m = await load();
    const from = Date.now();
    h.reply = () => (Date.now() - from < 400_000 ? new Response('{"error":"busy"}', { status: 429, headers: { "retry-after": "10" } }) : new Response('{"content":[]}'));
    const r = m.anthropic({ max_tokens: 12_000, messages: [{ role: "user", content: "part 9" }] });
    await vi.advanceTimersByTimeAsync(420_000);
    expect((await r).status).toBe(200);
  });
  it("a PDF the server couldn't read, or too much at once: said in its words", async () => {
    const m = await load();
    expect(await m.limitText(new Response('{"error":"pdf_not_counted","text":"I couldn\'t read that PDF just now."}', { status: 422 }))).toBe("I couldn't read that PDF just now.");
    expect(await m.limitText(new Response('{"error":{"message":"x"}}', { status: 422 }))).toBeNull();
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
  expect(row).not.toContain("Quick questions");
  const all = (everyday: string) => renderToStaticMarkup(createElement(MonthRow, { m: { percent: 100, resets: "2027-01-01", everyday } }));
  expect(all("on")).toContain("Quick questions still work.");
  expect(all("day")).toContain("They start again at");
  expect(all("none")).not.toMatch(/quick/i);
});

it("the real door to the server notes the month from any answer, for the account that asked", async () => {
  const door = await vi.importActual<typeof import("../src/main/account")>("../src/main/account");
  const m = await import("../src/main/monthLimit");
  const labels: unknown[] = [];
  vi.stubGlobal("fetch", async (u: string, i: { headers: Record<string, string> }) => (/functions/.test(u) && labels.push(i.headers["x-milo-what"]),
    /signup/.test(u) ? new Response(JSON.stringify({ access_token: "t", refresh_token: "r", expires_in: 3600, user: { id: "guest-1", is_anonymous: true } })) : new Response("{}", { headers: { "x-milo-month": head(33, "ok"), "x-milo-everyday": "on" } })),
  );
  expect(await door.ensureAccount()).toBe(true);
  await door.backend("claude", { body: "{}", what: "paper" });
  await door.backend("usage", { body: "{}" });
  vi.unstubAllGlobals();
  expect(labels).toEqual(["paper", undefined]);
  expect(m.monthNow("guest-1")).toMatchObject({ percent: 33, everyday: "on" });
});
