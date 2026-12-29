// What the Dec 29 2026 screens review found, kept from coming back. The decisions are pure (homeLogic.ts); how they are wired
// in is read from the source, as there is no browser in these tests.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { classOfName, deployWords, dueLine, dueTrouble, examSoon, feedOfPortal, gradeOfName, notAboutFiles, schoolUrl, stepsAfterLeaving, talkWords } from "../src/renderer/home/base/homeLogic";
import { classNamed } from "../src/renderer/home/base/madeList";
import { TOOLS } from "../src/renderer/home/base/data";
import { nothingKept, rewriteKept } from "../src/renderer/home/base/VoicePage";

const src = (f: string) => readFileSync(path.resolve(__dirname, "../src", f), "utf8");
const HOME = src("renderer/home/HomeApp.tsx"), BASE = (f: string) => src(`renderer/home/base/${f}`);
const between = (s: string, a: string, b: string) => {
  const i = s.indexOf(a), j = s.indexOf(b, i + a.length);
  expect(i >= 0 && j > i, `found: ${a}`).toBe(true);
  return s.slice(i, j);
};

describe("S1: a lab is its own class", () => {
  const X = { id: "x", name: "Statistical Analysis" }, L = { id: "l", name: "Statistical Analysis Lab" };
  it.each([[[X, L]], [[L, X]]])("whichever comes first", (classes) => {
    expect(classOfName(L.name, classes)?.id).toBe("l");
    expect(classOfName(X.name, classes)?.id).toBe("x");
  });
  it("never falls back to the other one", () => {
    expect(classOfName(L.name, [X])).toBeNull();
    expect(classOfName(X.name, [L])).toBeNull();
    expect(classNamed(L.name, [X])).toBeNull();
    expect(gradeOfName(L.name, [{ name: X.name, grade: 95 }])).toBeNull();
    expect(gradeOfName(X.name, [{ name: L.name, grade: 71 }, { name: X.name, grade: 95 }])).toBe(95);
  });
  it("Calculus I is not Calculus II, and a short name still finds its class", () => {
    const l = [{ id: "1", name: "Calculus I" }, { id: "2", name: "Calculus II" }];
    expect(classOfName("Calculus II", l)?.id).toBe("2");
    expect(classOfName("Calculus II", [l[0]])).toBeNull();
    expect(classOfName("Biology", [{ id: "b", name: "Bio" }])?.id).toBe("b");
    expect(classOfName("Statistics 101", [{ id: "s", name: "Statistics" }])?.id).toBe("s");
    expect(classOfName("", l)).toBeNull();
    expect(classOfName("Accounting I", [{ id: "a", name: "Accounting" }])?.id).toBe("a");
    expect(classOfName("Accounting", [{ id: "a", name: "Accounting I" }, { id: "b", name: "Accounting II" }])).toBeNull();
  });
});

describe("S2, S3: connecting school, and turning it off", () => {
  it("a school's name or its address, and nothing else", () => {
    expect(schoolUrl(" tcu ")).toBe("https://tcu.brightspace.com/d2l/home");
    expect(schoolUrl("myschool.brightspace.com")).toBe("https://myschool.brightspace.com");
    expect(schoolUrl("https://d2l.school.edu/d2l/home")).toBe("https://d2l.school.edu/d2l/home");
    for (const t of ["", "my school", "Baylor", "javascript:alert(1)", "file:///etc"]) expect(schoolUrl(t), t).toBeNull();
  });
  it("no button only asks him in the chat to connect it", () => {
    expect(HOME).not.toContain('send("Help me connect');
    expect(HOME).toContain('id="hb-school"');
    expect(between(HOME, "const connectTo = async", "const loadDueRef")).toMatch(/setItem\("milo\.portal"[\s\S]*setPortal\(url\)/);
  });
  it("the D2L calendar link goes with it, another calendar stays", () => {
    expect(feedOfPortal("https://tcu.brightspace.com/d2l/le/calendar/feed/x.ics", "tcu.brightspace.com")).toBe(true);
    expect(feedOfPortal("webcal://tcu.brightspace.com/x.ics", "https://tcu.brightspace.com/d2l/home")).toBe(true);
    expect(feedOfPortal("https://calendar.google.com/x.ics", "https://tcu.brightspace.com")).toBe(false);
    expect(feedOfPortal("", "")).toBe(false);
  });
  it("both windows hear the other one", () => {
    const app = between(src("renderer/App.tsx"), "const connectedRef = useRef", "// Greet once a day");
    expect(app).toMatch(/addEventListener\("storage"/);
    expect(app).toMatch(/e\.newValue \?\? ""[\s\S]*setPortal\(p\)/);
    expect(app).toMatch(/milo\.feed[\s\S]*setFeed/);
    expect(HOME).toMatch(/e\.key === "milo\.portal" && setPortal/);
  });
});

describe("S4: in a chat with files, what is for Milo goes to Milo", () => {
  it("the screen, the lecture, what's due, a reminder, stop", () => {
    for (const t of ["Look at my screen and help me with this", "Listen to my lecture", "What's due this week?", "Lock in for 50 minutes", "Cite this page", "Summarize this page", "Quiz me on this page", "Remind me to email my professor at 5", "stop", "Milo, stop.", "mute", "What’s next?"]) expect(notAboutFiles(t), t).toBe(true);
  });
  it("questions about the file stay with the file", () => {
    for (const t of ["When is the paper due?", "What's due in week 3 of this syllabus?", "Summarize this", "Quiz me on this", "Explain page 3", "What does it say about late work?", "Stop words: what are they?", "Cite this file", "listen, what is chapter 2 about"]) expect(notAboutFiles(t), t).toBe(false);
  });
  it("covers every tool that needs the screen", () => {
    const say = Object.values(TOOLS).flat().flatMap((t) => ("say" in t && /page|screen|lecture|lock in/i.test(t.say) ? [t.say] : [])).filter((t) => !/works cited/.test(t));
    expect(say.length).toBeGreaterThan(4);
    for (const t of say) expect(notAboutFiles(t), t).toBe(true);
  });
  it("send asks it before files get the line, both times", () => {
    const send = between(HOME, "const send = (raw", "// ---- files from the Mac");
    expect(send).toMatch(/files\.list\.length && !toHim/);
    expect(send).toMatch(/using = !go && !makes && !toHim/);
  });
});

describe("S5: Home while he works", () => {
  const now = 1e12, doing = { state: "doing" as const, at: now - 60_000 };
  it("keeps the steps he is in the middle of, and clears the rest", () => {
    expect(stepsAfterLeaving([doing], false, now)).toHaveLength(1);
    expect(stepsAfterLeaving([{ ...doing, at: now - 6 * 60_000 }], false, now)).toHaveLength(0);
    expect(stepsAfterLeaving([{ ...doing, at: now - 6 * 60_000 }], true, now)).toHaveLength(1);
    expect(stepsAfterLeaving([{ state: "done" as const, at: now }], false, now)).toHaveLength(0);
    expect(stepsAfterLeaving([{ ...doing, wait: true as const }], true, now)).toHaveLength(0);
  });
  it("Watch goes to the chat it was asked in, and that page is never taken for an empty one", () => {
    expect(between(HOME, "const watch = () =>", "const stopAll")).toMatch(/askedIn\.current[\s\S]*setChatId\(id\)[\s\S]*setView\("chat"\)/);
    expect(HOME).toContain('label: "Watch", go: watch');
    expect(HOME).toMatch(/const empty = .*&& !isOut;/);
  });
});

describe("S6: the talk box says what the mic does", () => {
  const d = { paused: false, mic: "", opening: false };
  it("listening only when it is", () => {
    expect(talkWords({ ...d, mic: "talk" }).text).toMatch(/listening/i);
    for (const x of [d, { ...d, opening: true }, { ...d, paused: true }, { ...d, paused: true, mic: "talk" }]) expect(talkWords(x).text, JSON.stringify(x)).not.toMatch(/is listening/);
    expect(talkWords({ ...d, last: { who: "you", text: "hi" } }).label).toBe("Thinking");
    expect(talkWords({ ...d, last: { who: "milo", text: "Hello" } })).toEqual({ text: "Hello", label: "Milo" });
  });
  it("search closes the mic on its way", () => {
    expect(between(HOME, 'e.key.toLowerCase() === "k"', 'e.key.toLowerCase() === "n"')).toContain('kind: "mic_off"');
    expect(HOME).toContain('overlay === "voice" && endVoice(), setOverlay("cmdk")');
  });
});

it("S7: paused, nothing is started, here or in the main process", () => {
  const f = between(HOME, "const startItem = (", "const stopAll");
  expect(f.indexOf("if (paused?.on) return")).toBeGreaterThan(0);
  expect(f.indexOf("if (paused?.on) return")).toBeLessThan(f.indexOf("M.home.action("));
  expect(between(src("main/main.ts"), 'ipcMain.handle("milo:assignment-route"', "openAssignment(")).toContain("if (isPaused()) return { ok: false, text: PAUSED_TEXT }");
});

describe("S8: exam night", () => {
  const now = Date.parse("2026-12-29T20:00:00Z"), e = (h: number, kind = "exam") => ({ kind, due_iso: new Date(now + h * 3600e3).toISOString() });
  it("is over once the exam is", () => {
    expect(examSoon([e(-1)], now)).toBeUndefined();
    expect(examSoon([e(-1), e(20)], now)).toEqual(e(20));
    expect(examSoon([e(40)], now)).toBeUndefined();
    expect(examSoon([e(5, "quiz")], now)).toBeUndefined();
  });
  it("the week plan is drawn on both pages of My week", () => {
    expect(HOME.split("{weekPanel}")).toHaveLength(3);
  });
});

describe("S9: D2L can't be reached", () => {
  const d = { err: "offline", loaded: true, pending: 0, n: 0, first: "" };
  it("is never 'all caught up' or checking for ever", () => {
    for (const x of [d, { ...d, loaded: false }, { ...d, n: 2 }]) {
      expect(dueLine(x)).toMatch(/couldn't reach D2L/);
      expect(dueLine(x)).not.toMatch(/caught up|Checking/);
    }
    expect(dueLine({ ...d, n: 2 })).toMatch(/^2 things due this week, last I saw/);
    expect(dueLine({ ...d, err: null })).toMatch(/all caught up/);
    expect(dueLine({ ...d, err: null, n: 1, first: "today" })).toBe("1 thing due this week. The first one is today.");
    expect(dueLine({ ...d, err: null, pending: 2 })).toMatch(/still checking 2/);
    expect([dueTrouble(null), !!dueTrouble("signin"), !!dueTrouble("setup")]).toEqual(["", true, true]);
  });
  it("there is a way to try again", () => {
    expect(HOME.match(/void tryAgain\(\)/g)!.length).toBeGreaterThanOrEqual(3);
  });
});

describe("S10: Write Like Me keeps what they gave it", () => {
  const ok = { ok: true as const, paragraphs: ["a"], changes: [], kept: 0 };
  it("a rewrite that lands after they left is there when they come back, and is asked once", async () => {
    const k = nothingKept();
    let land = (_: typeof ok) => {};
    const ask = vi.fn(() => new Promise<typeof ok>((r) => (land = r)));
    const a = rewriteKept(k, ask), b = rewriteKept(k, ask);
    land(ok);
    expect([await a, await b]).toEqual([ok, ok]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect([k.out, k.run]).toEqual([ok, null]);
  });
  it("one that fails can be asked again", async () => {
    const k = nothingKept();
    expect((await rewriteKept(k, () => Promise.reject(new Error("x")))).ok).toBe(false);
    expect([k.out, k.run]).toEqual([null, null]);
  });
  it("the last answer is kept on the way out, and forgetting asks first", () => {
    const s = BASE("VoicePage.tsx");
    expect(s).toMatch(/keep\(true\)[\s\S]{0,120}I'm done talking/);
    expect(s).toMatch(/window\.confirm\([^)]*\) && void change\(\{ do: "forget" \}\)/);
  });
});

describe("the small ones", () => {
  it("M1: a pressed assignment wins over words that were in the box, words typed after it win over it", () => {
    expect(deployWords("remind me", "remind me")).toBe("");
    expect(deployWords("do my lab", "remind me")).toBe("do my lab");
    expect(deployWords(" hi ", null)).toBe("hi");
  });
  it("M2: deleting a chat leaves them on the page they are on", () => expect(HOME).toMatch(/id === chatId && \(view === "chat" \? newChat\(\)/));
  it("M4: what didn't work is said", () => {
    expect(HOME).toContain("I couldn't delete that. Try again.");
    expect(HOME).toContain("!r.ok && setNotice(r.text)");
    expect(BASE("Room.tsx")).toMatch(/done === "failed" && <p/);
  });
  it("M5: the rooms' note goes once they can be read", () => expect(BASE("FriendsPage.tsx")).toMatch(/if \(r\?\.ok\) \(setNote\(\(n\) => \(n === unreached\.current \? "" : n\)\)/));
  it("M6: no wardrobe button that leads nowhere in the new look", () => expect(HOME).toMatch(/\{!base && <div className="hb-set">\s*<div>\s*<b>Milo's look/));
  it("M7, M8: the closed sidebar can't be tabbed into, a long class name fits", () => {
    expect(BASE("base.css")).toMatch(/translateX\(-100%\); visibility: hidden/);
    expect(BASE("base.css")).toMatch(/\.bx-side\.open \{[^}]*visibility: visible/);
    expect(BASE("look.css")).toMatch(/\.bf-for select \{ max-width: min\(100%/);
  });
  it("M9: closing search gives the focus back", () => expect(BASE("Finder.tsx")).toMatch(/from\?\.isConnected\) from\.focus\(\)/));
  it("M10: a scan on its way says so", () => expect(between(BASE("Attach.tsx"), "const keep = async", "const put = async")).toMatch(/f\.scan\)\) setReading\(\(n\) => n \+ 1\)[\s\S]*finally/));
  it("M11: Enter does nothing while he is paused", () => expect(BASE("Room.tsx")).toContain("if (!t || thinking || paused) return;"));
  it("Settings: a switch that couldn't be saved says so", () => expect(between(HOME, "const setPref = ", "useEffect(")).toMatch(/setNotice\("I couldn't save that/));
});

describe("M12: forget everything", () => {
  let dir = "";
  const rest = vi.fn();
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "milo-forget-"));
    rest.mockReset();
    vi.resetModules();
    vi.doMock("electron", () => ({ app: { getPath: () => dir } }));
    vi.doMock("../src/main/account", () => ({ userId: () => "u1", ownerId: () => null, mine: () => true, rest }));
    vi.doMock("../src/main/blackbox", () => ({ log: () => {} }));
    return () => rmSync(dir, { recursive: true, force: true });
  });
  const isDelete = (c: unknown[]) => (c[1] as { method?: string } | undefined)?.method === "DELETE";
  it("offline: what was forgotten doesn't come back, also after a restart", async () => {
    rest.mockRejectedValue(new Error("offline"));
    const m = await import("../src/main/memory");
    await m.forgetAll();
    vi.resetModules();
    const again = await import("../src/main/memory");
    rest.mockReset().mockResolvedValue(null);
    await again.syncMemories();
    expect(again.memories()).toEqual([]);
    expect(rest.mock.calls.every(isDelete), "the account's list isn't read before it is emptied").toBe(true);
  });
  it("back online: the account is emptied first, and what he learned since is put back", async () => {
    rest.mockResolvedValue(null);
    const m = await import("../src/main/memory");
    await m.forgetAll();
    await m.remember("Likes mornings");
    rest.mockReset().mockImplementation(async (_p: string, i?: { method?: string }) => (i?.method ? true : [{ fact: "Likes mornings" }]));
    await m.syncMemories();
    expect(isDelete(rest.mock.calls[0])).toBe(true);
    expect(rest.mock.calls.some((c) => (c[1] as { body?: { fact: string } })?.body?.fact === "Likes mornings")).toBe(true);
    expect(m.memories()).toEqual(["Likes mornings"]);
    rest.mockClear();
    await m.syncMemories();
    expect(rest.mock.calls.some(isDelete), "only once").toBe(false);
  });
});
