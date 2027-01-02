// Round 2 of "honest": what a second review found (R1 to R6). The real code; the AI, D2L, Chrome's extension, the screen and
// the network are fakes.
//   R1 a story that was never cleared is not "what the student gave"     R4 which brackets are spots, and what is said
//   R2 a right answer that looks like a stand-in                          R5 "the next week"
//   R3 signed out midway is not "no assignment"                           R6 an object that holds itself
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  process.env.MILO_NO_TELEMETRY = "1"; // (R6 turns it on, with a stand-in fetch)
  return {
    handlers: new Map<string, any>(),
    /** every call to the discussion AI, by tool name, with the text it was sent */
    calls: [] as { name: string; text: string }[],
    draft: null as any,
    /** what the after-writing check copies out, one for each check call; null = it is down */
    checks: [] as (string[] | null)[],
    // the made-up D2L
    chrome: true,
    folder: {} as Record<number, number>,
    /** after this many dropbox reads the sign-in is gone: dropbox and whoami answer 403 */
    diesAfter: Infinity,
    /** what whoami answers while the sign-in lives; "hang" = no answer at all */
    who: 200 as number | "hang",
    hung: [] as (() => void)[],
    /** what D2L was asked, in order. "open" = the check Milo's hidden page makes as it opens */
    seen: [] as string[],
    windows: 0,
    pick: "ok" as "ok" | "none",
    edits: 0,
    folderCalls: 0,
    answer(url: string, opening = false): { s: number; body: unknown } | "hang" {
      const dead = () => this.folderCalls >= this.diesAfter;
      if (/whoami/.test(url)) {
        this.seen.push(opening ? "open" : "whoami");
        if (dead()) return { s: 403, body: {} };
        if (opening) return { s: 200, body: {} };
        return this.who === "hang" ? "hang" : { s: this.who, body: { Identifier: "77" } };
      }
      if (/enrollments\/myenrollments/.test(url)) {
        const cls = (Id: number, Name: string) => ({ OrgUnit: { Id, Name, Code: "" }, Access: { CanAccess: true, EndDate: "2099-01-01T00:00:00Z" } });
        return { s: 200, body: { Items: [cls(1, "Composition 2"), cls(2, "Microeconomics"), cls(3, "World History")] } };
      }
      const id = Number(/\/(\d+)\/dropbox\/folders\//.exec(url)?.[1] ?? 0);
      if (!id) return { s: 404, body: {} };
      this.seen.push("folder");
      const s = dead() ? 403 : this.folder[id] ?? 200;
      this.folderCalls++;
      const work: Record<number, [string, string]> = { 1: ["Essay 3", "Argue a position on college sports."], 2: ["Econ memo", "Explain who pays for a trade policy."], 3: ["Reading log", "Log what you read about old empires."] };
      const [Name, Text] = work[id];
      return { s, body: s === 200 ? [{ Id: id * 10, Name, DueDate: null, CustomInstructions: { Text } }] : {} };
    },
  };
});

vi.mock("electron", async () => {
  const stub: any = await vi.importActual("./stubs/electron");
  const noop = stub.default;
  const app = new Proxy({}, {
    get: (_t, k) => (k === "then" ? undefined : k === "whenReady" ? () => new Promise(() => {}) : k === "getPath" || k === "getAppPath" ? () => "/nonexistent-milo-test" : k === "getVersion" ? () => "0.0.0" : k === "isPackaged" ? false : noop),
  });
  // Milo's own D2L page: it runs the real request script against the made-up D2L
  class FakeWin {
    /** its own whoami check, made once as it opens */
    checked = false;
    constructor() {
      h.windows++;
    }
    webContents = {
      setAudioMuted: () => {},
      loadURL: async () => {},
      getURL: () => "https://d2l.example.edu/d2l/home",
      getTitle: () => "Homepage",
      isLoading: () => false,
      executeJavaScript: async (js: string) => {
        const opening = !this.checked && js.includes("/users/whoami") && js.includes("(r) => r.status)");
        if (opening) this.checked = true;
        const fetch = async (url: string) => {
          const a = h.answer(url, opening);
          if (a === "hang") return new Promise<never>((_, no) => h.hung.push(() => no(new Error("gone"))));
          return { status: a.s, url, headers: { get: () => "application/json" }, text: async () => JSON.stringify(a.body) };
        };
        return new Function("fetch", "location", `return ${js}`)(fetch, { host: "d2l.example.edu" });
      },
    };
    loadURL = async () => {};
    isDestroyed = () => false;
    destroy = () => {};
    static getAllWindows = () => [];
  }
  return {
    ...stub,
    app,
    BrowserWindow: FakeWin,
    clipboard: { readText: async () => "", writeText: async () => {} },
    ipcMain: { handle: (c: string, f: unknown) => h.handlers.set(c, f), on: () => {}, once: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
  };
});
vi.mock("../src/main/bridge", async (orig) => ({
  ...(await orig<object>()),
  bridgeConnected: () => h.chrome,
  call: async (_cmd: string, a: { url: string }) => {
    const r = h.answer(a.url);
    if (r === "hang") return new Promise<never>((_, no) => h.hung.push(() => no(new Error("gone"))));
    return { s: r.s, t: "application/json", b: JSON.stringify(r.body), url: a.url };
  },
}));
vi.mock("../src/main/blackbox", async (orig) => ({ ...(await orig<object>()), log: () => {}, saveClip: () => {} }));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<object>()), backend: async () => null }));
vi.mock("../src/main/ownVoice", async (orig) => ({ ...(await orig<object>()), ownVoice: () => "" }));
vi.mock("../src/main/brain", async (orig) => ({
  ...(await orig<object>()),
  persona: () => "You are Milo.",
  callClaude: async () => ({ ok: false, text: "no AI in unit tests" }),
  callTool: async (body: any, name: string) => {
    const text = body.messages.map((m: any) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
    if (name === "pick_assignment") {
      if (h.pick === "none") return { ok: true, data: { pick: -1, why: "none" } };
      const [paper, list] = String(text).split("Assignments:\n");
      const want = /tariffs/.test(paper) ? "Econ memo" : "Essay 3";
      return { ok: true, data: { pick: Number(new RegExp(`\\[(\\d+)\\][^\\n]*${want}`).exec(list)?.[1] ?? -1), why: "topic" } };
    }
    if (name === "doc_plan") return h.edits++, { ok: true, data: { understood: "", answer: "Looks good.", summary: "", cant: "", notes: [], ops: [], requirements: [] } };
    h.calls.push({ name, text });
    if (name === "discussion_draft") return { ok: true, data: structuredClone(h.draft) };
    const next = h.checks.length ? h.checks.shift()! : [];
    // the check can only copy out what it was shown; a quote that is not there word for word stands for a paraphrase
    return next ? { ok: true, data: { sentences: next } } : { ok: false, text: "down" };
  },
}));
vi.mock("../src/main/classData", async (orig) => ({ ...(await orig<object>()), syllabusOf: async () => ({ title: "Syllabus", text: "Papers are in MLA format.", from: "lms" }) }));

import { draftDiscussion, openSpots, spotsText, type Draft } from "../src/main/discussions";
import { answerThem, toQuestions, type Ask } from "../src/main/homeworkAsk";
import { COULD_NOT, honest } from "../src/main/noAnswer";
import { MARKER } from "../src/main/paperFormat";
import { sweepCore, type SweepItemCore } from "../src/main/sweepCore";
import { askedDays } from "../src/renderer/dueWindow";

const realFetch = globalThis.fetch;
let sent: { url: string; body: string }[] = [];
beforeAll(() => void (globalThis.fetch = (async (u: string, i: { body: string }) => (sent.push({ url: String(u), body: i?.body }), new Response("{}"))) as never));
afterAll(() => void (globalThis.fetch = realFetch));

// ------------------------------------------------------------------------------------------------------------------------------
describe("R1: a story that was never cleared does not become theirs through a change", () => {
  const STORY = "Last Friday my friends all picked pizza and I went along even though I wanted tacos.";
  const STORY_2 = "My roommate made me switch majors and I still think about it.";
  const FILL = "Conformity is changing what you do to match a group, even when nobody asks you to. It shows up in small choices more than in big ones, and that is why it is easy to miss until much later.";
  const BODY = `${STORY} ${FILL}`;
  const REPLY = `${STORY_2} Do you think one person disagreeing first would change it?`;
  const TOPIC = { forumId: 1, topicId: 2, forum: "Discussions", name: "Week 6", prompt: "Describe a time you saw conformity in your own life. Reply to one classmate.", due: null, end: null, locked: false };
  const MATE = { id: 11, parentId: null, userId: 5, who: "Sarah Lee", subject: "s", at: "", text: "I think conformity mostly comes from wanting to belong, and the Asch line study shows how far people will go." };
  const DOWN = "Milo couldn't double-check this";
  const MAYBE = "Milo may have written something about you";

  const write = async (o: Partial<Parameters<typeof draftDiscussion>[0]> = {}) => {
    const r = await draftDiscussion({ course: "General Psychology", topic: TOPIC, posts: [MATE], me: 9, voice: [], ask: "do my discussion post", ...o });
    expect("error" in r, JSON.stringify(r)).toBe(false);
    return r as Draft;
  };
  /** The draft after a change, with a check that is up and finds both stories; and what that check was told the student gave. */
  const change = async (previous: Draft, o: Partial<Parameters<typeof draftDiscussion>[0]> = {}) => {
    h.calls = [];
    h.checks = [[STORY, STORY_2]];
    const r = await write({ previous, change: "make it a bit shorter", ...o });
    const check = h.calls.find((c) => c.name !== "discussion_draft")!;
    return { r, gave: check.text.slice(0, check.text.indexOf("\n\nPROMPT:\n")), writer: h.calls[0].text };
  };
  const unchecked = async (kind: "down" | "unplaced") => {
    h.checks = kind === "down" ? [null, null] : [["The friends chose pizza on a Friday (a quote that has no place)."]];
    const r = await write();
    expect(r.body).toContain(kind === "down" ? DOWN : MAYBE);
    h.calls = [];
    return r;
  };
  const noLine = (t: string) => t.replace(/^\[CHECK: Milo [^\]]*\]\n\n/, "");

  beforeEach(() => {
    h.calls = [];
    h.checks = [];
    h.draft = { subject: "Conformity", body: BODY, replies: [{ post: 0, body: REPLY }], checklist: [] };
  });

  it.each(["down", "unplaced"] as const)("the check was %s, then a change: the story is marked, not taken as given", async (kind) => {
    const { r, gave, writer } = await change(await unchecked(kind));
    expect(writer, "the writer still works from the last draft").toContain(STORY);
    expect(gave).not.toContain(STORY);
    expect(gave).not.toContain(STORY_2);
    expect(gave).not.toContain(FILL.slice(0, 40));
    expect(r.body).toMatch(/\[CHECK:[^\]]*Last Friday/);
    expect(r.replies[0].body).toMatch(/\[CHECK:[^\]]*My roommate/);
  });
  it("the line on a reply only: nothing of the draft, post included, is taken as given", async () => {
    const first = await unchecked("down");
    const { gave } = await change({ ...first, body: noLine(first.body) });
    expect(first.replies[0].body).toContain(DOWN);
    expect(gave).not.toContain(STORY);
    expect(gave).not.toContain(STORY_2);
  });
  it("their ask, change, name and own posted text are still theirs", async () => {
    const own = { ...MATE, id: 40, userId: 9, who: "Me", text: "I coach a youth soccer team on weekends, and that is where I see this most." };
    const { gave } = await change(await unchecked("down"), { ask: "reply to Sarah, my team shaved their heads", name: "Avery Example", posts: [MATE, own] });
    for (const mine of ["my team shaved their heads", "make it a bit shorter", "Avery Example", "I coach a youth soccer team"]) expect(gave).toContain(mine);
    expect(gave).not.toContain(STORY_2);
  });
  it("the check still can't run on the change: the line is there again", async () => {
    const first = await unchecked("down");
    h.checks = [null, null];
    const r = await write({ previous: first, change: "shorter" });
    expect(r.body).toContain(DOWN);
    expect(r.replies[0].body).toContain(DOWN);
    expect(r.spots).toBeGreaterThanOrEqual(2);
  });
  it.each(["down", "unplaced"] as const)("they deleted the line themselves (%s): the text is theirs", async (kind) => {
    const first = await unchecked(kind);
    const { gave } = await change({ ...first, body: noLine(first.body), replies: first.replies.map((x) => ({ ...x, body: noLine(x.body) })) });
    expect(gave).toContain(STORY);
    expect(gave).toContain(STORY_2);
  });
  it("a draft with an ordinary spot in it is still theirs outside the spot", async () => {
    h.checks = [[STORY]];
    const first = await write();
    expect(first.body).toContain("[CHECK: Milo can't know");
    const { gave } = await change(first);
    expect(gave).toContain(FILL.slice(0, 40));
    expect(gave).toContain(STORY_2);
    expect(gave).not.toContain(STORY);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------
describe("R2: a right answer that looks like a stand-in, with real work behind it", () => {
  const RIGHT = ["undefined", "Undefined", "null", "{}", "[]", "\u2205", "N/A", "NA", "pending", "-"];
  const NEVER = ["xx", "xxx", "tbd", "TBD", "todo", "placeholder", "answer", "answer here", "?", "...", "_", "", "none given"];
  const WORK = "A vertical line has no run, so the slope divides by zero.";
  const NO_WORK = ["", "w", "x", "...", "n/a", "answer here"];
  const Q = toQuestions([{ section: "", problem: "1", part: "", extra: "", asks: "What is the slope of the line x = 3?", files: [] }]);
  const a = (answer: string, work: string) => ({ id: Q[0].id, answer, work, calc: [], missing: "" });
  const twice = async (answer: string, work: string) => {
    let asks = 0;
    const ask: Ask = async () => (asks++, { ok: true, data: { answers: [a(answer, work)] } });
    const r = await answerThem([], Q, "", "", { ask });
    if (!r.ok) throw new Error(r.text);
    return { got: r.data[0].answer, asks };
  };
  /** one screen with one box; what is typed into it */
  const onPage = async (answer: string, work: string, fill = true) => {
    const typed: string[] = [];
    const item: SweepItemCore = { label: "1", answer, kind: "type", work };
    const o = await sweepCore(
      { plan: async (skip) => ({ ok: true, items: typed.length || skip.includes("1") ? [] : [{ ...item }], more: false }), fill: async (it) => (typed.push(it.answer), true), scroll: async () => false, top: async () => {}, stopped: () => false },
      { fill },
    );
    return { typed, o };
  };

  it.each(RIGHT)("second try: %j with real work is the answer (asked once more first)", async (t) => {
    const r = await twice(t, WORK);
    expect(r.got).toBe(t);
    expect(r.asks).toBe(t === "\u2205" ? 1 : 2);
  });
  it.each(RIGHT)("typing: %j with real work is typed", async (t) => {
    expect(honest({ kind: "type", answer: t, work: WORK }).answer).toBe(t);
    const { typed, o } = await onPage(t, WORK);
    expect(typed).toEqual([t]);
    expect(o.missed).toEqual([]);
  });
  it.each(RIGHT)("only shown: %j with real work is on the card", async (t) => {
    expect((await onPage(t, WORK, false)).o.results.map((r) => r.answer)).toEqual([t]);
  });
  it.each(RIGHT.filter((t) => t !== "\u2205"))("%j without real work stays rejected on both roads", async (t) => {
    for (const work of NO_WORK) {
      expect([work, (await twice(t, work)).got]).toEqual([work, null]);
      expect([work, honest({ kind: "type", answer: t, work }).answer]).toEqual([work, COULD_NOT]);
    }
    expect((await onPage(t, "")).typed).toEqual([]);
  });
  it.each(NEVER)("%j is never an answer, whatever the work says", async (t) => {
    const r = await twice(t, WORK);
    expect(r.got).toBeNull();
    expect(r.asks).toBe(2);
    if (t) expect(honest({ kind: "type", answer: t, work: WORK }).answer).toBe(COULD_NOT);
    expect((await onPage(t, WORK)).typed.filter(Boolean)).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------
describe("R3: signed out midway is not \"no assignment\"", () => {
  const PORTAL = "https://d2l.example.edu";
  const SAID = "I couldn't load your assignments from D2L, so I did this without the instructions and rubric. Ask me again in a minute if you want it checked against them.";
  const states: string[] = [];
  let skip = 0; // the clock only goes ahead, so nothing kept by an earlier test is still good

  beforeAll(async () => {
    vi.useFakeTimers(); // main.ts starts its own timers on load: they never fire here
    await import("../src/main/main");
    vi.useRealTimers();
    (await import("../src/main/d2l")).onD2lState((s) => states.push(s));
  }, 60000);
  beforeEach(() => {
    Object.assign(h, { chrome: true, folder: {}, diesAfter: Infinity, who: 200, pick: "ok", seen: [], folderCalls: 0 });
    skip += 7 * 60; // past the class list's 6 hours
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + skip * 60e3);
  });
  afterEach(() => {
    for (const end of h.hung.splice(0)) end();
    vi.restoreAllMocks();
  });

  const paper = (name: string, topic: "college" | "tariffs") =>
    `${name}\nProfessor Fake\n1 December 2026\n${Array.from({ length: 30 }, () => `This sentence is about ${topic} in some detail.`).join(" ")}`;
  async function ask(text: string) {
    h.seen = [];
    h.folderCalls = 0;
    const before = h.windows, edits = h.edits;
    states.length = 0;
    const r = await h.handlers.get("milo:paper-edit-text")({}, "edit my paper", text, "Your paper", PORTAL);
    expect(r.ok, r.text).toBe(true);
    expect(h.edits, "the paper was still worked on").toBeGreaterThan(edits);
    const first = h.seen.indexOf("folder"), after = first < 0 ? [] : h.seen.slice(first);
    const all: unknown[] = r.view ? [r.view.summary, r.view.answer, r.view.cant, r.view.missing, r.view.unchecked, r.view.unmatched, ...(r.view.notes ?? [])] : [r.answer || r.summary, r.cant, r.unmatched];
    return {
      assignment: String(r.assignment ?? ""),
      told: all.some((x) => typeof x === "string" && x.replace(/\u2019/g, "'").includes(SAID)),
      /** whoami reads once the classes' lists were being asked for (not a hidden page's own check as it opens) */
      whoami: after.filter((x) => x === "whoami").length,
      folders: h.folderCalls,
      windows: h.windows - before,
    };
  }
  /** D2L is back: the same paper, a minute later, is looked up again and gets its memo. */
  async function looksAgain(text: string) {
    Object.assign(h, { folder: {}, diesAfter: Infinity, who: 200, pick: "ok" });
    skip += 1;
    const again = await ask(text);
    expect(again.folders, "looked again").toBeGreaterThan(0);
    expect(again.assignment).toContain("Econ memo");
    expect(again.told).toBe(false);
  }

  it.each([["through Chrome", true], ["through Milo's own page", false]] as const)("the sign-in dies after the first class, %s: couldn't look, said, not kept", async (name, chrome) => {
    h.chrome = chrome;
    h.diesAfter = 1;
    const text = paper(`Midway ${name}`, "tariffs");
    const first = await ask(text);
    expect(first.assignment).toBe("");
    expect(first.whoami, "never asked over and over").toBeLessThanOrEqual(2); // (Chrome, then Milo's page; 0 if a page that just opened already said signed out)
    expect(first.told).toBe(true);
    expect(states, "the check flips nothing on its own").not.toContain("signin");
    await looksAgain(text);
  }, 60000);

  it.each([403, 401])("one class refuses (%i) and the sign-in is alive: a closed class, asked once, kept", async (status) => {
    h.folder = { 2: status };
    const text = paper(`Closed ${status}`, "tariffs");
    const first = await ask(text);
    expect([first.assignment, first.told, first.whoami]).toEqual(["", false, 1]);
    skip += 29;
    const again = await ask(text);
    expect([again.folders, again.whoami, again.told]).toEqual([0, 0, false]);
  }, 60000);

  it("the check uses the page that is there: no new window", async () => {
    h.chrome = false;
    h.folder = { 2: 403 };
    const first = await ask(paper("Same window", "tariffs"));
    expect([first.whoami, first.windows <= 1]).toEqual([1, true]);
    const opened = h.seen.slice(h.seen.indexOf("folder")).filter((x) => x === "open");
    expect(opened).toEqual([]);
  }, 60000);

  it("whoami answers an error: not known to be alive, so couldn't look", async () => {
    h.folder = { 2: 403 };
    h.who = 500;
    const text = paper("Who error", "tariffs");
    const first = await ask(text);
    expect(first.told).toBe(true);
    await looksAgain(text);
  }, 60000);

  it("whoami never answers: given up on in a few seconds, and it is D2L that is named", async () => {
    h.folder = { 2: 403 };
    h.who = "hang";
    const text = paper("Who hangs", "tariffs");
    const t0 = performance.now();
    const first = await ask(text);
    expect(performance.now() - t0).toBeLessThan(15000);
    expect(first.told).toBe(true);
    await looksAgain(text);
  }, 60000);

  it.each([
    ["nothing refused, no match", {}, "none"],
    ["a class with no dropbox (404), no match", { 2: 404 }, "none"],
    ["a class that failed (500), match elsewhere", { 2: 500 }, "ok"],
    ["a class refused, match elsewhere", { 2: 403 }, "ok"],
    ["nothing refused, a match", {}, "ok"],
  ] as const)("no extra request: %s", async (name, folder, pick) => {
    Object.assign(h, { folder, pick });
    const first = await ask(paper(`Quiet ${name}`, "college"));
    expect([first.whoami, first.told]).toEqual([0, false]);
    expect(first.assignment.includes("Essay 3")).toBe(pick === "ok");
  }, 60000);

  it("signed out midway but the match had already loaded: it is used, nothing asked, nothing said", async () => {
    h.diesAfter = 1;
    const first = await ask(paper("Loaded first", "college"));
    expect(first.assignment).toContain("Essay 3");
    expect([first.whoami, first.told]).toEqual([0, false]);
  }, 60000);
});

// ------------------------------------------------------------------------------------------------------------------------------
describe("R4: which brackets are spots", () => {
  const n = (body: string) => openSpots({ body, replies: [] });

  it.each([
    "[YOUR EXAMPLE: a time you went along]",
    "[your example: a time you went along]",
    "[Your Example: a time you went along]",
    "{YOUR EXAMPLE: a time you went along}",
    "{your example: a time}",
    "[CHECK: is this you?]",
    "[check: is this you?]",
    "{Check: is this you?}",
    "[ADD: the reading]",
    "[add: the reading]",
    "{ADD: the reading}",
    "[YOUR OPINION: what you think]",
    "[your name: here]",
    "{Your Experience: one time}",
    "Fine. [YOUR EXAMPLE: a time you",
  ])("%j is a spot", (t) => expect(n(t)).toBe(1));

  it.each([
    "he said [sic] this",
    "as shown [1]",
    "as shown [Smith 2020]",
    "the set {1, 2}",
    "press the [ADD] button",
    "[add] it to the cart",
    "[check out this link]",
    "[CHECKED]",
    "[ADD-ON]",
  ])("%j is no spot", (t) => expect(n(t)).toBe(0));

  it("counts each, in the post and the replies", () => {
    expect(openSpots({ body: "{your example: x} and [sic] and [check: y]", replies: [{ body: "[Add: z] [1]" }] })).toBe(3);
  });
  it("what is said, word for word", () => {
    expect(spotsText(1)).toBe("There is still 1 spot in [brackets] for you. Fill it in and take the brackets off, or delete it, then post.");
    expect(spotsText(3)).toBe("There are still 3 spots in [brackets] for you. Fill them in and take the brackets off, or delete them, then post.");
  });
  it("the paper's marked spots are as they were", () => {
    const text = "[YOUR EXAMPLE: a] [CHECK: b] [ADD: c] [MILO DIDN'T WRITE THIS PART: d] [your example: e] {CHECK: f} [sic]";
    expect(text.match(MARKER)).toEqual(["[YOUR EXAMPLE: a]", "[CHECK: b]", "[ADD: c]", "[MILO DIDN'T WRITE THIS PART: d]"]);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------
describe("R5: \"the next week\" is 7 days, and spaces don't matter", () => {
  it.each([
    "what's due for the next week",
    "what do I have during the next week",
    "anything due over the next week?",
    "what's due in the next week",
    "what's due within the next week",
    "What's due FOR THE NEXT WEEK",
    "what's due for  the   next week",
    "what's due in the next  week",
    "what's due this  week",
    "not  next week, this week",
    "next 7   days",
  ])("%j is 7", (said) => expect(askedDays(said)).toBe(7));
  it.each(["what's due next week", "what's due  next    week", "what do I have due next  week for bio"])("%j is 14", (said) => expect(askedDays(said)).toBe(14));
  it.each([
    ["what's due for the next weekend", null],
    ["what's due  next   weekend", null],
    ["what's due today", 0],
    ["what's due  tomorrow", 1],
    ["what's due", null],
  ] as [string, number | null][])("%j -> %s", (said, days) => expect(askedDays(said)).toBe(days));
});

// ------------------------------------------------------------------------------------------------------------------------------
describe("R6: an object that holds itself never throws out of track() or captureError()", () => {
  const EMAIL = "jane.doe@my.tcu.edu";
  const t = async () => (await import("../src/main/telemetry")) as any;
  const events = () => sent.filter((s) => s.url.endsWith("/batch/")).flatMap((s) => JSON.parse(s.body).batch as { event: string; properties: any }[]);
  const envelope = () => JSON.parse(sent.find((s) => s.url.includes("/envelope/"))!.body.split("\n")[2]);
  beforeEach(async () => {
    await (await t()).flush();
    sent = [];
    vi.stubEnv("MILO_NO_TELEMETRY", "");
  });
  afterEach(async () => {
    await (await t()).flush();
    vi.unstubAllEnvs();
  });
  const looped = () => {
    const o: any = { who: EMAIL, n: 3, list: [] as unknown[] };
    o.self = o;
    o.list.push(o, o.list);
    return o;
  };

  it("track", async () => {
    const m = await t();
    expect(() => m.track("looped", { detail: looped(), kind: "chat" })).not.toThrow();
    await m.flush();
    const e = events().find((x) => x.event === "looped")!;
    expect(e.properties).toMatchObject({ kind: "chat", detail: { who: "[email]", n: 3, self: "[circular]", list: ["[circular]", "[circular]"] } });
    expect(JSON.stringify(sent)).not.toContain("jane.doe");
  });
  it("track: the props hold themselves", async () => {
    const m = await t(), props = looped();
    expect(() => m.track("looped-props", props)).not.toThrow();
    await m.flush();
    expect(JSON.stringify(events().find((x) => x.event === "looped-props"))).toContain("[circular]");
  });
  it("captureError", async () => {
    const m = await t();
    expect(() => m.captureError(new Error(`no profile for ${EMAIL}`), "test", { job: looped() })).not.toThrow();
    expect(envelope().extra.job).toMatchObject({ who: "[email]", self: "[circular]" });
    expect(JSON.stringify(sent)).not.toContain("jane.doe");
  });
  it("the same object twice is not a loop: both are sent", async () => {
    const m = await t(), one = { who: EMAIL, n: 1 };
    m.track("twice", { a: one, b: one, list: [one, one] });
    await m.flush();
    const kept = { who: "[email]", n: 1 };
    expect(events().find((x) => x.event === "twice")!.properties).toMatchObject({ a: kept, b: kept, list: [kept, kept] });
    expect(JSON.stringify(sent)).not.toContain("[circular]");
  });
});
