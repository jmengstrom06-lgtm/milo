// Milo moves around in Aevos himself (src/renderer/aevosGo.ts). What a clear line means, what must still go to Chrome or
// D2L, and one short question when two classes fit or none does. No AI.
import { describe, expect, it } from "vitest";
import { aboutAevos, aevosLocal, answerGo, goFrom, resolveGo, type AevosGo } from "../src/renderer/aevosGo";
import { parse } from "../src/renderer/commands";
import { changesSomething } from "../src/renderer/listenFlow";
import { localRoute } from "../src/renderer/localRoute";
import { cleanAevos } from "../src/main/brain";
import { makeFriends, RoomError, type RoomServer } from "../src/main/friends";
import { decideClass, plainNote } from "../src/main/taskClass";
import { CASES } from "../evals/router.cases";

const CJ = "Introduction to Criminal Justice";
const classes = [
  { id: "cj", name: CJ, code: "CRJU 20413" },
  { id: "st", name: "Elementary Statistics", code: "MATH 10043" },
  { id: "wr", name: "Writing and Rhetoric", code: "ENGL 10803" },
  { id: "pc", name: "Understanding the Earth", code: "GEOL 10113" },
];
const say = (t: string) => aevosLocal(t, classes);
const chat = (id: string, title: string, classId: string | null, at: number) => ({ id, title, classId, at, messages: [{ role: "user" as const, text: title, at }] });
const chats = [chat("a", "Explain mens rea", "cj", 5), chat("b", "What is supply and demand", null, 9), chat("c", "Z scores and the normal curve", "st", 7), chat("d", "Causes of crime", "cj", 3)];
/** The real place a line ends at. */
const goes = (t: string) => {
  const g = say(t);
  if (!g) return null;
  const r = resolveGo(g, { classes, chats });
  return r.ok ? r.to : r.ask;
};

describe("Jake's sentence (Dec 28, by voice)", () => {
  it.each([
    "open up home page and go to introduction to criminal justice. Project and open a Chat?",
    "Open up home page and go to introduction to criminal justice project and open a chat",
    "open home, go to criminal justice, start a new chat",
    "Can you open up home base and then go to my criminal justice class and start a new chat and wait there for me",
    "go to criminal justice and open a chat",
    "open aevos, go to intro to criminal justice, and start a chat in there",
    "um, Milo, take me to criminal justice and make a new chat please",
    "start a new chat in criminal justice",
    "open a new chat for my criminal justice class",
    "new chat in introduction to criminal justice",
    "open a new criminal justice chat",
  ])("%s", (t) => expect(goes(t)).toEqual({ place: "new_chat", classId: "cj" }));
});

describe("every place, many ways", () => {
  const rows: [string, unknown][] = [
    ["open home", { place: "home" }],
    ["open up my home page", { place: "home" }],
    ["home base", { place: "home" }],
    ["take me home", { place: "home" }],
    ["go to aevos and wait there for me", { place: "home" }],
    ["show me the dashboard", { place: "home" }],
    ["go to criminal justice", { place: "class", classId: "cj" }],
    ["open my criminal justice project", { place: "class", classId: "cj" }],
    ["pull up my stats class", { place: "class", classId: "st" }],
    ["open writing and rhetoric", { place: "class", classId: "wr" }],
    ["go to writing and rhetoric and start a new chat", { place: "new_chat", classId: "wr" }],
    ["open home and go to geology", { place: "class", classId: "pc" }],
    ["show me my elementary statistics page in aevos", { place: "class", classId: "st" }],
    ["start a new chat", { place: "new_chat" }],
    ["open a new chat and wait for me", { place: "new_chat" }],
    ["open my last chat", { place: "chat", chatId: "b" }],
    ["go back to my last criminal justice chat", { place: "chat", chatId: "a" }],
    ["open my chat about supply and demand", { place: "chat", chatId: "b" }],
    ["go to stats and open my last chat", { place: "chat", chatId: "c" }],
    ["open the statistics chat", { place: "chat", chatId: "c" }],
    ["find my chat about z scores", { place: "chat", chatId: "c" }],
    ["open just me in criminal justice", { place: "screen", classId: "cj" }],
    ["go to criminal justice and open just me", { place: "screen", classId: "cj" }],
    ["open a screen for criminal justice by myself", { place: "screen", classId: "cj" }],
    ["open my criminal justice screen", { place: "screen", classId: "cj" }],
    ["go to stats and open a new screen", { place: "screen", classId: "st" }],
    ["open friends", { place: "friends" }],
    ["go to the friends page", { place: "friends" }],
    ["show me my open screens", { place: "friends" }],
    ["open my library", { place: "library" }],
    ["open home and go to the library", { place: "library" }],
    ["open my week", { place: "week" }],
    ["go to all tools", { place: "tools" }],
    ["open the aevos settings", { place: "settings" }],
    ["open settings in home base", { place: "settings" }],
  ];
  it.each(rows)("%s", (t, to) => expect(goes(t)).toEqual(to));
  it("typed in Aevos, settings can only be its own; said anywhere else it is the Mac's", () => {
    expect(aevosLocal("open settings", classes, { inHome: true })).toEqual({ place: "settings" });
    expect(say("open settings")).toBeNull();
  });
  it("the box on a class page brings its class", () => {
    expect(say(`start a new chat (for ${CJ})`)).toEqual({ place: "new_chat", cls: CJ.toLowerCase() });
    expect(goes(`open my library (for ${CJ})`)).toEqual({ place: "library" });
  });
});

describe("not his to read here: the web, other apps, schoolwork, anything more", () => {
  it.each([
    "open D2L", "go to criminal justice on D2L", "open my criminal justice class on brightspace", "open chrome and go to criminal justice",
    "open the criminal justice department website", "go to the home page of the TCU website", "go to the D2L home page", "open a chat with ChatGPT",
    "open Claude and start a new chat", "open google and look up criminal justice", "open my criminal justice grades", "open my criminal justice assignments",
    "start my criminal justice homework", "open the criminal justice study guide", "quiz me on criminal justice", "teach me criminal justice",
    "open my notes", "open the notes app in my Mac toolbar, make a new note", "open spotify", "open settings", "open my screen", "look at my screen",
    "open home depot", "go to the next question", "go home and do my laundry list", "close home base", "criminal justice", "what is a new chat", "how do I open a new chat",
    "delete my last chat", "don't open criminal justice", "go to criminal justice and quiz me on chapter 3", "open my chat about crime and quiz me on it",
    "go to criminal justice and delete the chat", "invite Sam to my criminal justice screen", "go to chapter 4", "open the file", "wait", "wait there for me", "okay", "",
    "make a chart of criminal justice", "start criminal justice", "open the group chat", "show me stats", "the TCU library website", "library hours", "go to the TCU library",
    "open the first one", "open my criminal justice folder", "write a paper on criminal justice", "go over criminal justice",
  ])("%s", (t) => expect(say(t)).toBeNull());
  it("no line of the router bench is taken, except the ones that are about Aevos", () => {
    const took = CASES.filter((c) => aevosLocal(c.say, classes)).filter((c) => ![c.expect.kind].flat().includes("aevos")).map((c) => c.say);
    expect(took).toEqual([]);
  });
  it("no classes yet: a class name is not guessed at", () => expect(aevosLocal("go to criminal justice", [])).toBeNull());
});

describe("two fit, or none: one short question, never a guess", () => {
  const two = [...classes, { id: "ce", name: "Criminal Justice Ethics", code: "CRJU 30113" }];
  it("two classes", () => {
    const g = aevosLocal("go to criminal justice and start a new chat", two)!;
    const r = resolveGo(g, { classes: two, chats });
    expect(r).toMatchObject({ ok: false, ask: expect.stringMatching(/^Which class: .* or .*\?$/) });
    if (r.ok) return;
    expect(r.options.map((o) => o.go)).toEqual(expect.arrayContaining([{ place: "new_chat", cls: CJ }, { place: "new_chat", cls: "Criminal Justice Ethics" }]));
    expect(answerGo(g, "the ethics one", { classes: two, chats })).toEqual({ place: "new_chat", cls: "Criminal Justice Ethics" });
    expect(answerGo(g, "what's the weather", { classes: two, chats })).toBeNull();
  });
  it("the whole name is not a question", () => expect(resolveGo({ place: "class", cls: CJ }, { classes: two, chats })).toMatchObject({ ok: true, to: { classId: "cj" } }));
  it("a class that isn't theirs", () => expect(resolveGo({ place: "new_chat", cls: "organic chemistry" }, { classes, chats })).toMatchObject({ ok: false, ask: "I don't see organic chemistry in your classes. Which one do you mean?" }));
  it("two chats in a class", () => {
    const r = resolveGo(say("open the criminal justice chat")!, { classes, chats });
    expect(r).toMatchObject({ ok: false, ask: `You have 2 chats in ${CJ}. Which one?` });
    if (!r.ok) expect(r.options.map((o) => o.to?.chatId)).toEqual(["a", "d"]);
  });
  it("no such chat, no chat at all, no class at all", () => {
    expect(goes("open my chat about photosynthesis")).toMatch(/^I can't find a chat about photosynthesis\./);
    expect(resolveGo({ place: "chat", chat: "last" }, { classes, chats: [] })).toMatchObject({ ok: false, options: [{ go: { place: "new_chat" } }] });
    expect(resolveGo({ place: "class", cls: "bio" }, { classes: [], chats })).toMatchObject({ ok: false, options: [] });
  });
});

describe("what the AI router says", () => {
  it("only the places there are", () => {
    expect(goFrom({ place: "new_chat", class_name: " criminal  justice " })).toEqual({ place: "new_chat", cls: "criminal justice" } satisfies AevosGo);
    expect(goFrom({ place: "chat", chat: "my last chat" })).toEqual({ place: "chat", chat: "last" });
    expect(goFrom({ place: "library", class_name: "bio" })).toEqual({ place: "library" });
    for (const p of ["delete", "not_mine", undefined]) expect(goFrom({ place: p })).toBeNull();
  });
  it("Aevos's own window is never handed to the computer agent", () => {
    for (const t of ["delete my last chat in Aevos", "rename the class in home base"]) expect(aboutAevos(t), t).toBe(true);
    for (const t of ["open D2L", "open chrome and search aevos", "open spotify"]) expect(aboutAevos(t), t).toBe(false);
  });
});

describe("on the way there", () => {
  const on = { aevos: { classes } };
  it("a clear line skips the card and the AI router; with the old Home nothing changes", () => {
    expect(localRoute("open up home page and go to introduction to criminal justice. Project and open a Chat?", on)).toMatchObject({ kind: "aevos", via: "own", skipCard: true });
    expect(localRoute("go to criminal justice and start a new chat", {})).toBeNull();
    expect(localRoute("move to the top left", on)).toMatchObject({ kind: "move" });
  });
  it("going somewhere waits for no OK; with something more after it, the words decide", () => {
    expect(changesSomething("open criminal justice and start a new chat", { kind: "aevos", place: "new_chat" })).toBe(false);
    expect(changesSomething("open criminal justice and delete my notes", { kind: "aevos", place: "class", after: "delete my notes" })).toBe(true);
    expect(changesSomething("open criminal justice", null)).toBe(true);
  });
  it("the AI router's answer is held to the places there are", () => {
    expect(cleanAevos({ kind: "aevos", place: "new_chat", class_name: "crim" }, { aevos: { classes } })).toEqual({ kind: "aevos", place: "new_chat", class_name: "crim" });
    expect(cleanAevos({ kind: "aevos", place: "trash" as never }, { aevos: { classes } }).place).toBe("home");
    expect(cleanAevos({ kind: "aevos", place: "library" }, {}).place).toBe("home"); // (the old Home has no Library)
    expect(cleanAevos({ kind: "task" }, {})).toEqual({ kind: "task" });
  });
  it("'open home base and ...' is no longer cut down to just opening it", () => {
    const p = (t: string) => parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind;
    for (const t of ["open home base", "show my dashboard please"]) expect(p(t), t).toBe("home");
    for (const t of ["open home base and quiz me on chapter 3", "open home depot"]) expect(p(t), t).not.toBe("home");
  });
});

describe("a note with no class goes to General (Dec 28)", () => {
  const k = [{ id: "cj", name: CJ, code: "", subject: "history" as const }, { id: "st", name: "Elementary Statistics", code: "", subject: "stats" as const }];
  const note = (said: string) => decideClass({ said, classes: k, general: plainNote(said), recentClassId: "cj" });
  it("no question, and not the class of the last thing he did", () => {
    expect(note("make a note to work really hard on developing the system")).toMatchObject({ classId: null, ask: null });
    expect(note("write down that I have a flight on Tuesday")).toMatchObject({ classId: null, ask: null });
  });
  it("a class he names still counts", () => expect(note("make a note in stats that the exam moved to Monday").classId).toBe("st"));
  it("a note about what is on the screen is decided as before", () => {
    for (const t of ["make notes on this page", "summarize this for my notes", "take notes from this lecture"]) expect(plainNote(t), t).toBe(false);
    for (const t of ["make a note that says work hard", "note that this week is busy", "remember to call the bank"]) expect(plainNote(t), t).toBe(true);
  });
});

describe("Friends off: asked once, then left alone (Dec 28: 19 asks in 20 minutes)", () => {
  it("the app's own looks stop, the student's looks still ask", async () => {
    let asks = 0, on = false;
    const f = makeFriends(() => ({ me: () => "u", select: async () => { asks++; if (!on) throw new RoomError("off"); return []; } }) as unknown as RoomServer);
    for (let i = 0; i < 5; i++) expect(await f.list()).toMatchObject({ ok: false, code: "off", text: "Friends isn't switched on yet." });
    expect(asks).toBe(1);
    expect(await f.list(true)).toMatchObject({ code: "off" });
    expect(asks).toBe(2);
    on = true;
    expect(await f.list(true)).toMatchObject({ ok: true });
    expect(await f.list()).toMatchObject({ ok: true }); // (on: looks go on as before)
    expect(asks).toBe(4);
  });
});
