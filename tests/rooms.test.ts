import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { covers, needsPage } from "../src/main/aside";
import { PICK_AREA, whereGoes } from "../src/renderer/exact";
import { forClass, GROUPS, IN_ROOM, TOOLS, toolWords } from "../src/renderer/home/base/data";

const all = GROUPS.flatMap((g) => TOOLS[g]);
const tool = (n: string) => all.find((t) => t.name === n)!;

describe("the rooms", () => {
  it("open with Jake's main tool", () => {
    expect(GROUPS.map((g) => TOOLS[g][0].name)).toEqual(["Snap and Solve", "Write Like Me", "Study guide", "Find sources", "My week"]);
  });
  it("never show a tool that isn't built", () => {
    expect(all.map((t) => t.name).join("|")).not.toMatch(/plagiarism|humaniz|detector|gpa|photo/i);
  });
  it("show 3 or 4 tools, never a wall", () => {
    expect(IN_ROOM).toBe(4);
    for (const g of GROUPS) expect(TOOLS[g].length).toBeGreaterThanOrEqual(3);
  });
  it("Snap and Solve says what the app takes as: draw a box", () => expect(PICK_AREA.test(toolWords(tool("Snap and Solve"), null).text)).toBe(true));
});

describe("a tool opened in a class", () => {
  it("already knows the class", () => {
    expect(toolWords(tool("Study guide"), "Financial Accounting")).toEqual({ text: "Make me a study guide for Financial Accounting on ", send: false });
    expect(toolWords(tool("Final exam"), "Stats").send).toBe(true);
  });
  it("on the home page nothing about a class is said", () => {
    for (const t of all) expect(toolWords(t, null).text).not.toContain("{c}");
    for (const t of all) expect(toolWords(t, "Stats").text).not.toContain("{c}");
    expect(toolWords(tool("Final exam"), null).send).toBe(false);
    expect(toolWords(tool("Write Like Me"), "Stats")).toEqual({ text: "", send: false }); // it opens its own page: nothing is ever sent for it
  });
  it("exact commands stay exactly as the app knows them, in a class too", () => {
    for (const n of ["Snap and Solve", "Check my work", "Edit my paper", "Cite this page", "Answer this homework"]) expect(toolWords(tool(n), "Stats")).toEqual(toolWords(tool(n), null));
  });
});

describe("where a click really goes", () => {
  // the tools with an exact road: the name on the button and the thing that opens must stay the same thing
  const ROAD: Record<string, string> = { "Snap and Solve": "pick_area", "Answer this homework": "instant:sweep", "Fill in this worksheet": "instant:sweep", "Check my work": "instant:checkwork", "Write a paper": "instant:paper", "Edit my paper": "instant:edit_paper", "Works cited page": "instant:cite", "Cite this page": "instant:cite_page", "Quiz me": "instant:quiz", "Listen to my lecture": "lecture", "My week": "instant:week", "What's due": "radar:list", "Lock in": "lockin" };
  for (const [name, road] of Object.entries(ROAD))
    it(name, () => {
      for (const c of [null, "Financial Accounting"]) {
        const w = toolWords(tool(name), c);
        expect(whereGoes(w.send ? w.text : `${w.text}supply and demand`)).toBe(road);
      }
    });
  it("the final exam score, asked in a class", () => expect(whereGoes(toolWords(tool("Final exam"), "Financial Accounting").text)).toBe("forecast"));
  it("Quiz me reads the open page (he can't quiz on a lecture by that sentence), so it never says lecture", () => expect(JSON.stringify(tool("Quiz me"))).not.toMatch(/lecture/i));
  it("the message box names the class once", () => {
    expect(forClass("explain bonds", "Stats")).toBe("explain bonds (for Stats)");
    expect(forClass("Make me flashcards for Stats on z scores", "Stats")).toBe("Make me flashcards for Stats on z scores");
    expect(forClass("Graph y=x^2", "Stats")).toBe("Graph y=x^2");
    expect(forClass("  ", "Stats")).toBe("  ");
  });
});

describe("home steps aside only when Milo needs the page behind it", () => {
  it("for the screen tools", () => {
    for (const n of ["Snap and Solve", "Answer this homework", "Check my work", "What's on my screen", "Quiz me", "Fill in this worksheet", "Summarize this page", "Cite this page"]) expect(needsPage(toolWords(tool(n), null).text), n).toBe(true);
  });
  it("not for the others, or for a question", () => {
    for (const n of ["Study guide", "My week", "What's due", "Find sources", "Write a paper", "Edit my paper", "Lock in", "Teach me"]) expect(needsPage(toolWords(tool(n), "Stats").text), n).toBe(false);
    for (const t of ["what's due this week?", "explain bonds", "Explain this problem: 3x+5=20", "When is this assignment due?", "Can you do this problem another way?", "Check my answers: 1. B 2. C", "quiz me on bonds", `Look at my screen ${"and this ".repeat(20)}`, "", null as unknown as string]) expect(needsPage(t)).toBe(false);
  });
  it("a typed order for the page counts too", () => {
    for (const t of ["handle this", "help me with this", "solve this problem", "Milo, look at my screen"]) expect(needsPage(t), t).toBe(true);
  });
  it("only when it covers most of the screen it is on", () => {
    const s = { x: 0, y: 25, width: 1440, height: 875 };
    expect(covers({ x: 0, y: 25, width: 1440, height: 875 }, s)).toBe(true);
    expect(covers({ x: 60, y: 30, width: 1320, height: 860 }, s)).toBe(true);
    expect(covers({ x: 0, y: 25, width: 720, height: 875 }, s)).toBe(false);
    expect(covers({ x: 1500, y: 25, width: 1440, height: 875 }, s)).toBe(false);
  });
  it("the ask is sent once, after the window is gone, and never lost", () => {
    const src = readFileSync(new URL("../src/main/home.ts", import.meta.url), "utf8");
    expect(src).toContain('w.once("minimize", once), w.minimize()');
    expect(src).toContain("if (went) return;");
    expect(src).toContain("setTimeout(once, 2500)");
    expect(src).toContain("if (held) return void held.push(go);"); // "stop" said meanwhile stays behind it
    expect(src).toMatch(/!withEnv\(prefs\(\)\)\.newHome .*return go\(\)/); // the old Home base: exactly as before
  });
});
