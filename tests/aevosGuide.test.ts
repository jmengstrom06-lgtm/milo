// The guide Milo answers from (src/main/aevosGuide.ts) has to be true. Everything here holds it to the real app: a tool, page
// or router kind with no entry fails, and so does a button that isn't on screen or a line that doesn't do what it says. No AI.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asksWhatHeDoes, CAN_DO, GUIDE, guideFor, guideIndex, guideSays, guideSteps, offered } from "../src/main/aevosGuide";
import { AEVOS_PLACES } from "../src/main/aevosPlaces";
import { chatPrompt, setNewHome } from "../src/main/brain";
import { lectureCommand } from "../src/main/lectureNotes";
import { aevosLocal } from "../src/renderer/aevosGo";
import { parse } from "../src/renderer/commands";
import { whereGoes } from "../src/renderer/exact";
import { localRoute } from "../src/renderer/localRoute";
import { controlWords } from "../src/renderer/micPolicy";
import { forClass, TOOLS } from "../src/renderer/home/base/data";
import { CASES } from "../evals/router.cases";

const CJ = "Introduction to Criminal Justice";
const all = (dir: string): string => fs.readdirSync(dir, { withFileTypes: true }).map((d) => (d.isDirectory() ? all(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? fs.readFileSync(path.join(dir, d.name), "utf8") : "")).join("\n");
const ui = all("src/renderer/home");
const said = (s: string) => [...s.matchAll(/“([^”]+)”/g)].map((m) => m[1]);

describe("the guide covers the app", () => {
  it("every tool in Aevos has an entry, and no entry names a tool that is gone", () => {
    const real = Object.values(TOOLS).flat().map((t) => t.name).sort();
    expect(GUIDE.flatMap((e) => e.tools ?? []).sort()).toEqual(real);
  });
  it("every page he can open has an entry", () => {
    const pages = AEVOS_PLACES.filter((p) => !["home", "class", "new_chat", "chat", "screen", "not_mine"].includes(p));
    expect(pages.filter((p) => !GUIDE.some((e) => e.place === p))).toEqual([]);
  });
  it("every kind of thing the router can start has an entry", () => {
    const src = fs.readFileSync("src/main/brain.ts", "utf8"), from = src.indexOf("export type RouteKind =");
    const kinds = [...src.slice(from, src.indexOf(";", from)).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    const talk = ["chat", "ask", "move", "close", "open_result"]; // (not tools)
    expect(kinds.filter((k) => !talk.includes(k) && !GUIDE.some((e) => e.kinds?.includes(k)))).toEqual([]);
  });
  it("ids and names are one of a kind", () => expect(new Set(GUIDE.map((e) => e.id)).size).toBe(GUIDE.length));
});

describe("the guide is true", () => {
  for (const e of GUIDE) {
    it(`${e.name}: every button is named in it and is on screen`, () => {
      for (const c of e.clicks) {
        expect(e.how, c).toContain(c);
        expect(ui.includes(`>${c}<`) || ui.includes(`"${c}"`) || new RegExp(`>\\s*${c}\\s*<`).test(ui), `"${c}" is not on any page`).toBe(true);
      }
    });
    it(`${e.name}: every line to say does something, without the AI router`, () => {
      const PARTS: Record<string, string> = { "write a 3 page paper on": " the moon", "what's my grade in": " statistics", "look up": " why the sky is blue", "my classes are": " stats and biology" };
      // read by the AI router: each is a real case in evals/router.cases.ts or a line in its own description
      const ROUTER = ["any new emails?", "build me a GPA calculator", "help me with this", "do my discussion post", "look up", "what's my grade in", "open spotify"];
      for (const s of said(e.how)) {
        const t = s + (PARTS[s] ?? ""), to = whereGoes(t), p = parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk: false }).kind;
        const does = to !== "router" || !!aevosLocal(t, []) || !!lectureCommand(t) || !!controlWords(t) || p !== "chat" || ROUTER.includes(s);
        expect(does, `“${s}” does nothing on its own (${to}, ${p})`).toBe(true);
      }
    });
  }
  it("the ones that matter most land where the entry says", () => {
    expect(lectureCommand("listen to my lecture")).toMatchObject({ do: "start" });
    expect(lectureCommand("class is over")).toEqual({ do: "stop" });
    expect(whereGoes("let me pick an area")).toBe("pick_area");
    expect(whereGoes("lock in for 50 minutes")).toBe("lockin");
    expect(aevosLocal("open write like me", [])).toEqual({ place: "voice" });
    expect(aevosLocal("open friends", [])).toEqual({ place: "friends" });
    expect(controlWords("turn on hands-free")).toBe("mic_on");
    expect(controlWords("mute")).toBe("mic_off");
  });
  it("the shortcuts are the ones the app registers", () => {
    const main = fs.readFileSync("src/main/main.ts", "utf8");
    for (const k of ["Shift+H", "Shift+Space", "Shift+Y", "Shift+2", "Shift+0"]) expect(main, k).toContain(`"CommandOrControl+${k}"`);
  });
});

describe("a question about him gets the true answer", () => {
  it.each([
    ["is there a lecture listener in this aevos system", "lecture"],
    ["Is there a lecture listener?", "lecture"],
    ["do you have a lecture recorder", "lecture"],
    ["does aevos have a lecture tool", "lecture"],
    ["how do I use the lecture listener", "lecture"],
    ["where is snap and solve", "snap"],
    ["how do I use Write Like Me?", "voice"],
    ["what is write like me", "voice"],
    ["is there a humanizer in this app", "voice"],
    ["does this app have a citation generator", "cite"],
    ["how do I add a file", "reading"],
    ["how do i connect my google calendar", "connect"],
    ["where are my past chats", "library"],
    ["how do I turn on hands-free", "talk"],
    ["what does lock in do", "lockin"],
    ["what are the keyboard shortcuts", "help"],
    ["can I study with a friend in this app", null], // (looser: his chat answers it, with the guide)
    ["how do I report a bug", "help"],
    ["where are the settings in this app", "help"],
    ["is there a whiteboard in aevos", "screen"],
    ["does aevos have a graphing calculator", "graph"],
    ["can aevos draft emails", "mail"],
    ["tell me about the lecture listener", "lecture"],
    ["is there a flashcard maker", "study"],
    ["is there a planner in aevos", "week"],
  ])("%s", (t, id) => expect(guideFor(t)?.id ?? null).toBe(id));
  it("a class page's own ending changes nothing", () => expect(guideFor(`is there a lecture listener (for ${CJ})`)?.id).toBe("lecture"));
  it("the answer says yes, what it is and how", () => {
    const t = "is there a lecture listener in this aevos system", a = guideSays(t, guideFor(t)!);
    expect(a).toMatch(/^Yes\. I listen to your class/);
    expect(a).toContain("“listen to my lecture”");
    expect(guideSays("how do I use the lecture listener", guideFor("how do I use the lecture listener")!)).not.toMatch(/^Yes/);
  });
  it.each([
    "is there a quiz tomorrow", "is there homework due friday", "do i have a paper due", "how do I graph a parabola", "how do i cite a book in MLA", "what is a derivative",
    "how do I write a thesis statement", "what is opportunity cost", "how does supply and demand work", "do you have a favorite class", "what are my grades", "where is my exam",
    "how do I study for the bar exam", "what is a library card", "is there a lecture tomorrow", "is there a lecture on friday", "what did the professor say in the lecture", "can you listen to my lecture",
    "listen to my lecture", "open write like me", "what's due this week", "how do i use a semicolon", "what is the criminal justice system", "does milo ventimiglia have a brother", "is there a friend request", "what is a focus group", "",
    "is there a d2l app", "is there a google app", "what are the due dates", "is there a due date for this", "what is the discussion post about", "where is the discussion board", "do you have the lecture notes", "what is on the whiteboard", "is there a study room", "where is the study room",
    "how do i use a graphing calculator", "what is a works cited page", "what is privacy", "what is feedback", "what is dictation", "what is pomodoro", "what is undo", "how do i deploy", "what is deploy",
  ])("not about him: %s", (t) => expect(guideFor(t)).toBeNull());
  it("no line of the router bench is taken unless it is a question for his chat", () => {
    const took = CASES.filter((c) => guideFor(c.say) || asksWhatHeDoes(c.say)).filter((c) => ![c.expect.kind].flat().some((k) => ["chat", "kit_menu"].includes(k))).map((c) => c.say);
    expect(took).toEqual([]);
  });
  it.each(["what can you do", "What can you do?", "what can aevos do", "how do I use this app", "what tools do you have", "what features are in this app", `what can you do (for ${CJ})`])("everything: %s", (t) => expect(asksWhatHeDoes(t)).toBe(true));
  it.each(["what can you do about my grade", "what can you do with this", "how do I use this formula", "what do you do on weekends with friends"])("not everything: %s", (t) => expect(asksWhatHeDoes(t)).toBe(false));
  it("no card and no AI for it, with Aevos on; nothing changes without it", () => {
    expect(localRoute("is there a lecture listener", { aevos: { classes: [] } })).toMatchObject({ kind: "chat", via: "own", skipCard: true });
    expect(localRoute("is there a lecture listener", {})).toBeNull();
  });
});

describe("his chat is given the guide", () => {
  const ask = (...l: string[]) => chatPrompt(l.map((content) => ({ role: "user" as const, content })));
  it("with Aevos on, every tool is in it, and the steps for the one they ask about", () => {
    setNewHome(() => true);
    const p = ask("could this thing sit through my econ lecture for me and write notes?");
    for (const e of GUIDE) expect(p, e.name).toContain(`- ${e.name}: `);
    expect(p).toContain("Never say you don't have something that is on it");
    expect(p).toContain("“listen to my lecture”");
    // a follow-up keeps the subject
    expect(ask("tell me about the lecture listener", "ok how do i stop it")).toContain("“class is over”");
    // the part that is the same every time comes first, so it is read from the cache
    expect(p.indexOf("Lecture listener")).toBeLessThan(p.indexOf("Right now it is"));
    setNewHome(() => false);
  });
  it("without Aevos nothing of it is said", () => expect(ask("is there a lecture listener")).not.toContain("Write Like Me"));
  it("it stays small: every chat pays for it", () => {
    expect(guideIndex().length).toBeLessThan(4200);
    expect(guideSteps(["what is a derivative"])).toBe("");
    expect(guideSteps(["lecture notes flashcards paper essay worksheet snap and solve grades due dates library"]).length).toBeLessThan(2200);
    expect(CAN_DO.length).toBeLessThan(330);
  });
});

describe("asking for the lecture listener starts it", () => {
  it.each([
    "i need you to listen to my lecture", "I want you to record my class", "will you listen to my lecture", "can you take notes in class for me", "start the lecture listener",
    "turn on the lecture listener", "open the lecture listener", "let's record my lecture", "hey milo, I'd like you to listen to class",
  ])("%s", (t) => expect(lectureCommand(t)).toMatchObject({ do: "start" }));
  it("from a class page it knows the class", () => {
    expect(lectureCommand(`i need you to listen to my lecture (for ${CJ})`)).toEqual({ do: "start", course: CJ.toLowerCase() });
    expect(lectureCommand(`listen to my stats lecture (for ${CJ})`)).toEqual({ do: "start", course: "stats" });
  });
  it.each(["is there a lecture listener", "how do I record my lecture", "i need you to read my lecture slides", "summarize my lecture", "I need you to listen to me", "quiz me on my last lecture", "i recorded my class yesterday", "start recording my screen",
    "i need to listen to my lecture for tomorrow's quiz", "i want to listen to the lecture she posted", "i need you to listen to the lecture i missed", "will you take notes on the lecture slides", "um can you take notes on this lecture pdf",
    "would you record my class grades in a table", "i need to record my class presentation", "let's listen to music in class", "could you record the lecture times in my calendar", "i need you to listen to my lecture and then quiz me", "listen to last week's lecture",
    "record my grades for the class", "i want you to record my grades for this class", "take notes on this chapter for class", "i need you to take notes on chapter 4 for class", "i need you to take notes during the movie for class"])("not: %s", (t) => expect(lectureCommand(t)).toBeNull());
  it("the mic goes on only for a line that is surely the student's, on both roads", () => {
    const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
    expect(app).toMatch(/lc\?\.do === "start"\) return void \(sureTurn \? startLecture/);
    expect(app).toMatch(/case "lecture":[\s\S]{0,400}if \(!sureLine\) return/);
  });
  it("his offer is read from the chat itself", () => {
    const q = "is there a planner in aevos", a = `${guideSays(q, guideFor(q)!)} Want me to open it?`;
    expect(offered(q, a)).toBe("week");
    expect(offered("what can you do", `${CAN_DO} Want me to open All tools?`)).toBe("tools");
    expect(offered(q, "It is due Friday.")).toBeNull();
    expect(guideSays(q, guideFor(q)!, true).length).toBeLessThan(200); // (short out loud)
  });
  it("whole commands keep their own words on a class page", () => {
    for (const t of ["mute", "turn on hands-free", "hold this", "what can you do?", "let me pick an area", "what's next?", "is there a lecture listener"]) expect(forClass(t, CJ), t).toBe(t);
    expect(forClass("help me study", CJ)).toBe(`help me study (for ${CJ})`);
  });
});
