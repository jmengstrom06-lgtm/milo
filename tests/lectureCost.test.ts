// Cost plan part 4: the Mac hears the class and waits when it can't; the small model writes the notes and code checks them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notesMiss } from "../src/main/lectureNotes";

const h = vi.hoisted(() => ({
  dir: "", ready: true, can: true, model: "ready" as "ready" | "downloading" | "failed", paused: false, local: true,
  run: null as any, backend: null as any, tool: null as any, notes: [] as any[],
}));
vi.mock("electron", () => ({ app: { getPath: () => h.dir, getAppPath: () => h.dir, isPackaged: false }, powerSaveBlocker: { start: () => 1, stop: () => {}, isStarted: () => true } }));
vi.mock("../src/main/blackbox", () => ({ log: () => {} }));
vi.mock("../src/main/pause", () => ({ isPaused: () => h.paused }));
vi.mock("../src/main/prefs", () => ({ prefs: () => ({ localLecture: h.local, noRecord: [], okRecord: [] }), setPrefs: () => {}, recordDecision: () => "go" }));
vi.mock("../src/main/account", () => ({ account: () => ({ signedIn: true }), backend: (...a: any[]) => h.backend(...a), userId: () => "u" }));
vi.mock("../src/main/onDevice", () => ({
  localEars: { ready: () => h.ready, prepare: () => {}, run: (...a: any[]) => h.run(...a) },
  canHear: () => h.can,
  waitForEars: async () => ((h.ready = h.model === "ready"), h.model),
}));
vi.mock("../src/main/brain", () => ({ callTool: (...a: any[]) => h.tool(...a), persona: () => "Milo." }));
vi.mock("../src/main/kitipc", () => ({ addNote: (n: any) => (h.notes.push(n), { id: "n1" }), removeNote: () => {}, setNoteCourse: () => {} }));
vi.mock("../src/main/library", () => ({ saveItem: () => ({ id: "s1" }), moveItem: () => {} }));
vi.mock("../src/main/classes", () => ({ classById: () => null, classNamed: () => null }));
vi.mock("../src/main/google", () => ({ googleStatus: () => ({ connected: false }), calendarNow: async () => [] }));

/** A loud second of 16 kHz sound. */
const wav = () => {
  const b = Buffer.alloc(44 + 32000);
  b.write("RIFF", 0);
  for (let i = 44; i < b.length; i += 2) b.writeInt16LE(8000, i);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};
const WORDS = "the mitochondria makes energy for the cell and ".repeat(10);
const DRAFT = { title: "Cells", summary: "Energy in the cell.", sections: [{ heading: "Mitochondria", points: ["mitochondria make energy", "the cell uses energy"] }], key_terms: [], exam_alerts: [], flashcards: [{ q: "What makes energy?", a: "mitochondria" }, { q: "For what?", a: "the cell" }], questions: [] };
const sent: { route: string; body: any }[] = [];
const server = (status = 200, body: unknown = { ok: true, text: WORDS }) => async (route: string, init: { body: unknown }) => (sent.push({ route, body: init.body }), new Response(JSON.stringify(body), { status }));
const routes = () => sent.map((s) => s.route);

let lecture: typeof import("../src/main/lecture");
const launch = async () => {
  vi.resetModules();
  lecture = await import("../src/main/lecture");
};
const start = async () => (await lecture.startLecture("", true)) as { id: string };
const file = (id: string, f: string) => path.join(h.dir, "lectures", id, f);
const meta = (id: string) => JSON.parse(fs.readFileSync(file(id, "meta.json"), "utf8"));
const settle = () => vi.advanceTimersByTimeAsync(20_000);
const done = async (p: Promise<any>) => (await vi.advanceTimersByTimeAsync(60_000), p);

beforeEach(async () => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-lec-cost-"));
  Object.assign(h, { ready: true, can: true, model: "ready", paused: false, local: true, notes: [] });
  h.run = vi.fn(async () => WORDS);
  h.backend = server();
  h.tool = vi.fn(async () => ({ ok: true, data: DRAFT }));
  sent.length = 0;
  delete process.env.DEEPGRAM_API_KEY;
  vi.useFakeTimers();
  await launch();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(h.dir, { recursive: true, force: true });
});

describe("a restart in the middle of a class", () => {
  it("goes on with the next piece, never over the first ones, and hears it", async () => {
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    lecture.addChunk(id, 1, wav());
    await settle();
    expect((await start()).id).toBe(id); // the new window gets the same class, and counts from 0
    for (const n of [0, 1, 2]) lecture.addChunk(id, n, wav());
    await settle();
    expect([0, 1, 2, 3, 4].map((n) => fs.existsSync(file(id, `chunk-00${n}.txt`)))).toEqual([true, true, true, true, true]);
    expect(meta(id).chunks).toBe(5);
    expect(h.run).toHaveBeenCalledTimes(5);
  });
});

describe("LECTURE_LOCAL", () => {
  it("model not ready in class: nothing goes to the server, and after class it waits for the model", async () => {
    h.ready = false;
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect([sent.length, fs.existsSync(file(id, "chunk-000.txt"))]).toEqual([0, false]);
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect([sent.length, h.run.mock.calls.length]).toEqual([0, 1]);
  });

  it("only the third real try, one after class, goes to the server, with the sound as it is", async () => {
    h.run = vi.fn(async () => Promise.reject(new Error("crash")));
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect([h.run.mock.calls.length, sent.length, meta(id).fails[0].count]).toEqual([1, 0, 1]);
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect([h.run.mock.calls.length, routes()]).toEqual([3, ["lecture-stt"]]);
    expect(Buffer.from(sent[0].body).equals(Buffer.from(wav()))).toBe(true);
  });

  it("the server has no room: the audio waits, one line, one call, and it is tried later", async () => {
    h.can = false;
    h.backend = server(429, { error: "lecture_limit", text: "no" });
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    lecture.addChunk(id, 1, wav());
    await settle();
    const r = await done(lecture.finishLecture(id));
    expect(r.text).toBe("Your class is saved. You're out of lecture listening for now, so your notes come later.");
    expect([sent.length, fs.existsSync(file(id, "chunk-000.wav")), meta(id).done]).toEqual([1, true, undefined]);
    h.backend = server();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(meta(id).done).toBe(true);
  });

  it("an older server without the route: wait", async () => {
    h.can = false;
    h.backend = server(404, { error: "no_route" });
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: false, later: true, text: "I saved the whole class. Your notes will come a bit later." });
    expect(fs.existsSync(file(id, "chunk-000.wav"))).toBe(true);
  });

  it("the switch for hearing on this Mac is off: the server, in class too", async () => {
    h.local = false;
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect([routes(), h.run.mock.calls.length]).toEqual([["lecture-stt"], 0]);
  });

  it("LECTURE_LOCAL off: as before, a failure in class goes to the cloud with a pass", async () => {
    vi.stubEnv("MILO_SAVE_LECTURE_LOCAL", "0");
    h.run = vi.fn(async () => Promise.reject(new Error("crash")));
    h.backend = async (route: string, init: { body: unknown }) => (sent.push({ route, body: init.body }), new Response(JSON.stringify({ access_token: "t" })));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: WORDS }] }] } }))));
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect([routes(), fs.existsSync(file(id, "chunk-000.txt"))]).toEqual([["deepgram-token"], true]);
    vi.unstubAllGlobals();
  });

  it.each([["Milo was opened again", true], ["a day passed", false]])("the model can't be had: the server is allowed once %s", async (_n, reopened) => {
    h.ready = false;
    h.model = "failed";
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    expect(await done(lecture.finishLecture(id))).toMatchObject({ later: true });
    expect(sent.length).toBe(0);
    if (reopened) await launch();
    else vi.setSystemTime(Date.now() + 25 * 3600_000);
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect(routes()).toEqual(["lecture-stt"]);
  });

  /** A two-piece class whose second piece is loud and this Mac hears no words in it. */
  const noisy = async () => {
    h.run = vi.fn(async (f: string) => (f.endsWith("chunk-001.wav") ? "" : WORDS));
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    lecture.addChunk(id, 1, wav());
    await settle();
    return id;
  };
  it.each([
    ["offline", async () => null],
    ["a broken server", server(502, {})],
    ["busy", server(429, { error: "busy" })],
    ["no room", server(429, { error: "lecture_limit" })],
  ])("a noisy piece waits while the server can't take it (%s), and is heard when it can", async (_n, down) => {
    h.backend = down;
    const id = await noisy();
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: false, later: true });
    expect([fs.existsSync(file(id, "chunk-001.txt")), fs.existsSync(file(id, "chunk-001.wav")), h.notes.length]).toEqual([false, true, 0]);
    h.backend = server(200, { ok: true, text: "osmosis was said here" });
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(meta(id).done).toBe(true);
    expect(h.notes[0].body).toContain("osmosis was said here");
    expect(h.notes[0].body).not.toContain("couldn't be heard");
  });

  it("the server heard it and there was nothing: an empty piece, nothing to tell", async () => {
    h.backend = server(200, { ok: true, text: "" });
    const id = await noisy();
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect(h.notes[0].body).not.toContain("couldn't be heard");
  });

  it.each([["days with no way to hear it", async () => null, 5 * 24 * 3600_000], ["a server without the route", server(404, {}), 0]])("given up on after %s: said in the note, its sound kept", async (_n, down, later) => {
    h.backend = down;
    const id = await noisy();
    if (later) {
      await done(lecture.finishLecture(id));
      vi.setSystemTime(Date.now() + later);
    }
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect(h.notes[0].body).toMatch(/About 2 minutes around \d{1,2}:\d\d couldn't be heard\./);
    expect([fs.existsSync(file(id, "chunk-000.wav")), fs.existsSync(file(id, "chunk-001.wav"))]).toEqual([false, true]);
  });

  it("a piece this Mac breaks on and the server refuses doesn't hold the class for good: a told gap after days", async () => {
    h.backend = server(400, { error: "bad_audio" });
    const id = await noisy();
    h.run = vi.fn(async (f: string) => { if (f.endsWith("chunk-001.wav")) throw new Error("crash"); return WORDS; });
    fs.rmSync(file(id, "chunk-001.txt"), { force: true });
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: false, later: true });
    vi.setSystemTime(Date.now() + 5 * 24 * 3600_000);
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect(h.notes[0].body).toMatch(/couldn't be heard\./);
    expect(fs.existsSync(file(id, "chunk-001.wav"))).toBe(true);
  });

  it("no piece heard at all: the class waits as long as it takes, and is made when the server can", async () => {
    h.backend = server(429, { error: "month_limit" });
    h.run = vi.fn(async () => { throw new Error("crash"); });
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    lecture.addChunk(id, 1, wav());
    await settle();
    await done(lecture.finishLecture(id));
    vi.setSystemTime(Date.now() + 9 * 24 * 3600_000);
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: false, later: true });
    expect([meta(id).done, fs.existsSync(file(id, "chunk-000.wav"))]).toEqual([undefined, true]);
    h.backend = server(200, { ok: true, text: WORDS });
    await vi.advanceTimersByTimeAsync(3 * 3600_000); // (he tries again by himself)
    expect([meta(id).done, h.notes.length]).toEqual([true, 1]);
  });

  it("a piece that couldn't be saved is a told gap, not a class that never ends", async () => {
    const real = fs.writeFileSync;
    const full = vi.spyOn(fs, "writeFileSync").mockImplementation(((f: any, d: any, o: any) => {
      if (String(f).endsWith("chunk-001.wav")) throw new Error("ENOSPC");
      return real(f, d, o);
    }) as typeof fs.writeFileSync);
    const { id } = await start();
    expect([0, 1, 2].map((n) => lecture.addChunk(id, n, wav()))).toEqual([true, false, true]);
    await settle();
    full.mockRestore();
    expect(await done(lecture.finishLecture(id))).toMatchObject({ ok: true });
    expect(h.notes[0].body).toMatch(/About 2 minutes around .* couldn't be heard\./);
    expect(meta(id).done).toBe(true);
  });

  it("at launch, leftovers wait while Milo is paused", async () => {
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    await launch();
    h.paused = true;
    expect(await done(lecture.finishLeftovers())).toBe(0);
    expect(h.tool).not.toHaveBeenCalled();
    h.paused = false;
    await vi.advanceTimersByTimeAsync(3 * 3600_000);
    expect(meta(id).done).toBe(true);
  });
});

describe("LECTURE_NOTES", () => {
  const run = async () => {
    const { id } = await start();
    lecture.addChunk(id, 0, wav());
    await settle();
    return done(lecture.finishLecture(id));
  };
  const bodies = () => (h.tool as any).mock.calls.map((c: any[]) => c[0]);
  it("good notes: the small model, once", async () => {
    expect(await run()).toMatchObject({ ok: true });
    expect(bodies()).toEqual([expect.objectContaining({ model: "claude-haiku-5-5", effort: "medium", what: "lecture" })]);
  });
  it("thin notes: the big one once, asked as before", async () => {
    h.tool = vi.fn(async (b: any) => ({ ok: true, data: b.model.includes("haiku") ? { ...DRAFT, flashcards: [] } : DRAFT }));
    await run();
    expect(bodies().map((b: any) => b.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(Object.keys(bodies()[1])).toEqual(["model", "max_tokens", "what", "system", "tools", "tool_choice", "messages"]);
    expect(bodies()[1].max_tokens).toBe(8000);
  });
  it("the month has no room for the big one: the small one's notes, said to be shorter", async () => {
    h.tool = vi.fn(async (b: any) => (b.model.includes("haiku") ? { ok: true, data: { ...DRAFT, flashcards: [] } } : { ok: false, text: "You've used all of this month's AI." }));
    expect(await run()).toMatchObject({ ok: true });
    expect(h.notes[0].body).toContain("A shorter version: this month's AI is used up.");
  });
  it("off: only the big one", async () => {
    vi.stubEnv("MILO_SAVE_LECTURE_NOTES", "0");
    await run();
    expect(bodies()).toEqual([expect.objectContaining({ model: "claude-sonnet-5-5", max_tokens: 8000 })]);
    expect(bodies()[0].effort).toBeUndefined();
  });
});

describe("the checks on the small model's notes", () => {
  const topics = ["osmosis membrane", "mitochondria respiration", "ribosome protein", "nucleus chromosome", "lysosome digestion", "chloroplast pigment", "vesicle transport", "cytoskeleton filament", "receptor signaling", "apoptosis caspase"];
  const talk = topics.map((t) => `Now ${t} matters here. `.repeat(12)).join("") + "The quiz on osmosis is Friday. It produces thirty six molecules, about ninety five percent, since nineteen eighty four.";
  const good = {
    title: "Cells",
    summary: "Parts of the cell.",
    sections: [{ heading: "One", points: topics.slice(0, 5).concat("36 molecules, 95%, 0.95, since 1984") }, { heading: "Two", points: topics.slice(5) }],
    key_terms: [],
    exam_alerts: ["Quiz on osmosis Friday"],
    flashcards: [...topics.slice(0, 5), ...topics.slice(0, 5)].map((t) => ({ q: t, a: t })),
    questions: [],
  };
  it("good notes pass, spoken numbers and all", () => expect(notesMiss(good, talk)).toEqual([]));
  it("a missing field", () => expect(notesMiss({ ...good, questions: undefined }, talk)).toContain("incomplete"));
  it("too little", () => expect(notesMiss({ ...good, flashcards: [] }, talk)).toEqual(["thin"]));
  it("only the start of the class", () => expect(notesMiss({ ...good, sections: [{ heading: "One", points: topics.slice(0, 4) }] }, talk)).toContain("coverage"));
  it("the quiz was not flagged", () => expect(notesMiss({ ...good, exam_alerts: [] }, talk)).toEqual(["alerts"]));
  it("a number nobody said", () => expect(notesMiss({ ...good, summary: "There are 42 parts." }, talk)).toEqual(["numbers"]));
  const also = (more: string, change: Partial<typeof good> = {}) => notesMiss({ ...good, ...change }, `${talk} ${more}`);
  it.each([
    "Osmosis gradients will be on the final.",
    "Expect osmosis gradients on Thursday's test.",
    "I will ask you about osmosis gradients.",
    "Meiosis crossover. You need to know this.",
    "Know this cold: meiosis crossover.",
    "Meiosis crossover will be tested.",
  ])("flagged: %s", (s) => expect(also(s)).toContain("alerts"));
  it("an alert for it passes", () => expect(also("Meiosis crossover. You need to know this.", { exam_alerts: [...good.exam_alerts, "Know meiosis crossover"] })).toEqual([]));
  it('"we test whether" is no test', () => expect(also("We test whether meiosis crossover happens.")).toEqual([]));
  it("decades and dozens", () => expect(also("It was big in the nineteen nineties, with two dozen labs.", { summary: "Big in the 1990s, 24 labs." })).toEqual([]));
  it("a small number the class counted otherwise", () => {
    expect(also("The heart has four chambers.", { summary: "It has 3 chambers." })).toEqual(["numbers"]);
    expect(also("The heart has four chambers.", { summary: "It has 4 chambers, in 3 steps." })).toEqual([]);
  });
});

describe("talking to him when the month is used up", () => {
  const said = async () => (await import("../src/main/ears")).transcribe(wav());
  const usedUp = () => server(429, { error: "month_limit", text: "You've used all of this month's AI." });
  it("this Mac hears them, the quick way", async () => {
    h.backend = usedUp();
    h.run = vi.fn(async () => "what's due tomorrow");
    expect(await said()).toEqual({ ok: true, text: "what's due tomorrow" });
    expect(h.run.mock.calls[0][3]).toBe(true);
  });
  it("not ready: the server's words, as before", async () => {
    h.backend = usedUp();
    h.ready = false;
    expect(await said()).toEqual({ ok: false, text: "You've used all of this month's AI." });
  });
});
