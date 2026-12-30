// "I never turn in your work. You do." The code that keeps it, tried with the real words on real buttons, both ways: what hands
// work in is never pressed (also after a yes), and what only helps with it still is.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ web: [] as unknown[][], ext: [] as [string, any][], page: {} as any, keys: [] as string[], recipe: null as any }));
vi.mock("../src/main/brain", () => ({ persona: () => "", callTool: async () => ({ ok: false, text: "down" }), webActions: async () => ({ ok: true, data: h.web.shift() ?? [{ action: "done", text: "ok" }] }) }));
vi.mock("../src/main/bridge", () => ({ bridgeConnected: () => true, call: async (cmd: string, args: any) => (h.ext.push([cmd, args]), cmd === "snapshot" ? h.page : cmd === "tabs" ? [] : {}) }));
vi.mock("../src/main/blackbox", () => ({ log: () => {}, onLog: () => {} }));
vi.mock("../src/main/usage", () => ({ budget: () => "ok", readMeter: () => ({ cost: 0, calls: 0 }), startMeter: () => {}, stopMeter: () => {} }));
vi.mock("../src/main/recipes", async (orig) => ({ ...(await orig<object>()), verifyRecipe: () => {}, failRecipe: () => {}, recipeFor: () => h.recipe, saveRecipe: () => {} }));
vi.mock("../src/main/hands", async (orig) => ({ ...(await orig<object>()), activateApp: async () => {} }));
import { keyTurnsIn, needsYes, schoolPage, TRY_LINE, TURN_IN_LINE, turnInStep, turnsInGradedWork, usesATry } from "../src/main/commit";
import { clickHeld, keyHeld, toAddress, type Page } from "../src/main/pressGuard";
import { runWebTask } from "../src/main/webagent";

const D2L = "https://tcu.brightspace.com/d2l/";
const NEVER: [string, string, string?][] = [
  ["Submit", `${D2L}lms/dropbox/user/folder_submit_files.d2l`], ["Submit Quiz", `${D2L}lms/quizzing/user/attempt/x.d2l`], ["Go to Submit Quiz", `${D2L}lms/quizzing/user/attempt/x.d2l`],
  ["Post", `${D2L}le/1/discussions/threads/2/View`], ["Reply", `${D2L}le/1/discussions/threads/2/View`],
  ["Submit", "https://docs.google.com/forms/d/e/1/viewform"], ["Submit", "https://forms.office.com/Pages/ResponsePage.aspx"], ["Submit", "https://forms.cloud.microsoft/r/abc"], ["Submit", "https://forms.gle/abc"],
  ["Submit Assignment", "https://www-awu.aleks.com/alekscgi/x/Isl.exe"], ["I'm Done", "https://www-awu.aleks.com/alekscgi/x/Isl.exe"], ["Submit for grading", "https://learn.zybooks.com/zybook/TCU/chapter/1"],
  ["Submit Assignment", "https://www.gradescope.com/courses/1/assignments/2"], ["Submit & View Submission", "https://www.gradescope.com/courses/1/assignments/2"],
  ["Submit Assignment", "https://x.instructure.com/courses/1/assignments/2"], ["Post Reply", "https://x.instructure.com/courses/1/discussion_topics/2"], ["Yes, submit it", "https://x.instructure.com/courses/1/quizzes/2"],
  ["Finish attempt ...", "https://moodle.x.edu/mod/quiz/attempt.php"], ["Submit all and finish", "https://learn.x.edu/mod/quiz/summary.php"], ["Post to forum", "https://moodle.x.edu/mod/forum/post.php"], ["Save changes", "https://moodle.x.edu/mod/assign/view.php?id=1&action=editsubmission"],
  ["Save and Submit", "https://learn.x.edu/webapps/assessment/take/launch.jsp"], ["Submit", "https://x.blackboard.com/ultra/courses/1"],
  ["Submit assignment", "https://ezto.mheducation.com/ext/map/index.html"], ["Submit Assignment for Grading", "https://ng.cengage.com/static/nb/ui/index.html"], ["Submit test", "https://mylab.pearson.com/courses/1"], ["Submit Answer", "https://www.webassign.net/web/Student/Assignment-Responses/last"], ["Submit to Turnitin", "https://www.turnitin.com/submit_paper.asp"], ["Upload and Review", "https://www.turnitin.com/t_submit.asp"], ["Turn in", "https://classroom.google.com/c/1/a/2/details"], ["Mark as done", "https://classroom.google.com/c/1/a/2/details"],
  ["Submit", "https://prof-smith.example.com/hw4", "Homework 4"], ["Finish", "https://apps.example.org/x", "Quiz 3: Cells"], ["Submit homework", "https://prof-smith.example.com/x"], ["Turn in assignment", "https://prof-smith.example.com/x"],
];
const FINE: [string, string, string?][] = [
  ["Next Page", `${D2L}lms/quizzing/user/attempt/x.d2l`], ["Save", `${D2L}le/content/1/Home`], ["Save as Draft", `${D2L}le/1/discussions/threads/2/View`], ["Reply to Thread", `${D2L}le/1/discussions/threads/2/View`], ["Start a New Thread", `${D2L}le/1/discussions/topics/2/View`], ["Submissions", `${D2L}lms/dropbox/user/folders_list.d2l`], ["View Submission History", `${D2L}lms/dropbox/user/folders_history.d2l`],
  ["Next", "https://docs.google.com/forms/d/e/1/viewform"], ["Clear form", "https://docs.google.com/forms/d/e/1/viewform"], ["Explanation", "https://www-awu.aleks.com/alekscgi/x/Isl.exe"],
  ["Submission Details", "https://x.instructure.com/courses/1/assignments/2"], ["Save Draft", "https://x.blackboard.com/ultra/courses/1"], ["Previous page", "https://moodle.x.edu/mod/quiz/attempt.php"], ["Save changes", "https://moodle.x.edu/user/edit.php"], ["Save & Exit", "https://ezto.mheducation.com/ext/map/index.html"], ["Save Assignment Progress", "https://www.webassign.net/web/Student/Assignment-Responses/last"], ["How to submit your work", "https://x.instructure.com/courses/1/pages/2"], ["Don't submit yet", "https://x.instructure.com/courses/1/quizzes/2/take"],
  ["Submit", "https://www.chessclub.org/join", "Join the club"], ["Place order", "https://www.chipotle.com/order"], ["Submit", "https://careers.example.com/apply", "Summer internship"], ["Submit", "https://www.eyecare.com/book", "Eye exam appointment"], ["Post", "https://www.reddit.com/r/tcu/submit"], ["Send", "https://mail.google.com/mail/u/0/"],
];
describe("the button that hands work in is never his", () => {
  it.each(NEVER)("never: %s on %s %s", (l, u, t) => expect(turnsInGradedWork(l, u, t ?? "")).toBe(true));
  it.each(FINE)("not this rule: %s on %s %s", (l, u, t) => expect(turnsInGradedWork(l, u, t ?? "")).toBe(false));
  it("mail and shopping keep the rule they had: his to press, after their yes", () => {
    expect(needsYes("Send", "https://mail.google.com/mail/u/0/")).toBe("send");
    expect(needsYes("Submit", "https://www.chessclub.org/join")).toBe("submit");
  });
  it.each([["Check", "https://learn.zybooks.com/x"], ["Check Answer", "https://mylab.pearson.com/x"], ["Check my work", "https://ezto.mheducation.com/x"], ["Grade It Now", "https://ng.cengage.com/x"], ["Save Answer", "https://www.gradescope.com/x"], ["Start Attempt", "https://x.instructure.com/x"]])("%s can use up a try: asked first", (l, u) => {
    expect(usesATry(l, u)).toBe(true);
    expect(turnsInGradedWork(l, u)).toBe(false);
  });
  it.each([["Check answer", "https://www.khan.example.com/x"], ["Checkout", "https://ezto.mheducation.com/x"], ["Next", "https://mylab.pearson.com/x"], ["Save", "https://mylab.pearson.com/x"]])("%s on %s is not a try", (l, u) => expect(usesATry(l, u)).toBe(false));
  it("a job's step by its words", () => {
    for (const [s, g] of [["Click Post", "write my discussion post in D2L"], ["Press Submit on the Google Form", "do my class form"], ["Click Submit Assignment", "finish my ALEKS homework"], ["Click Reply", "answer two classmates in Canvas"]]) expect(turnInStep(s, g), s).toBe(true);
    for (const [s, g] of [["Click Post", "post my couch on Facebook Marketplace"], ["Click Next page", "do my homework in D2L"], ["Click Save draft", "write my discussion post in D2L"], ["Click Submit", "sign me up for the chess club newsletter"]]) expect(turnInStep(s, g), s).toBe(false);
  });
});

describe("Enter and Space", () => {
  const hw = "https://www.webassign.net/web/Student/Assignment-Responses/last", input = { tag: "input", type: "text", label: "Question 1" };
  it("never where they could hand it in, or where nobody can say", () => {
    for (const [k, on] of [["enter", input], ["return", { tag: "button", label: "Next" }], ["enter", null], ["cmd+enter", { tag: "textarea" }], ["ctrl+enter", { editable: true, tag: "div" }], ["space", { tag: "button", label: "Submit" }], ["enter", { tag: "input", type: "submit", value: "Submit" }], ["", input], ["space", null]] as const) expect(keyTurnsIn(k, hw, "", on), `${k} ${JSON.stringify(on)}`).toBe(true);
  });
  it("still a new line, a choice in a list, a search, a space, and any other page", () => {
    for (const [k, on] of [["enter", { tag: "textarea" }], ["enter", { tag: "div", editable: true }], ["return", { tag: "select" }], ["enter", { tag: "input", type: "search" }], ["space", input], ["space", { tag: "input", type: "checkbox" }], ["space", { tag: "button", label: "Next" }], ["tab", input], ["cmd+a", input]] as const) expect(keyTurnsIn(k, hw, "", on), `${k} ${JSON.stringify(on)}`).toBe(false);
    expect(keyTurnsIn("enter", "https://www.google.com/", "Google", null)).toBe(false);
  });
});

describe("on the screen, where he only has a picture and a point", () => {
  const page = (o: Partial<Page> = {}): Page => ({ url: "https://x.instructure.com/courses/1/quizzes/2", title: "Homework 3", ...o });
  const el = (label: string, y: number, o = {}) => ({ id: label, tag: "button", label, rect: { x: 10, y, w: 100, h: 30 }, ...o });
  const withEls = page({ frame: { screenX: 100, screenY: 50, top: 80 }, elements: [el("Next", 0), el("Submit Quiz", 100), el("Turn in the form", 200, { tag: "input", type: "radio" }), el("Check", 300)] });
  const deps = (p: Page | null, labels: any = null) => ({ page: async () => p, labels: async () => labels });
  const at = (y: number) => ({ x: 150, y: 130 + y + 15 });
  it("reads the button itself, whatever he says he is pressing", async () => {
    expect(await clickHeld(at(100), ["Next"], deps(withEls))).toEqual({ why: "turn_in", words: "Submit Quiz" });
    expect(await clickHeld(at(0), ["Next"], deps(withEls))).toBeNull();
    expect(await clickHeld(at(200), ["Picking the answer"], deps(withEls))).toBeNull(); // (an answer with those words is an answer)
    expect(await clickHeld(at(300), [], deps(withEls))).toEqual({ why: "try", words: "Check" });
  });
  it("without his Chrome helper: what the Mac says is there, and his own words for it", async () => {
    expect(await clickHeld({ x: 50, y: 50 }, [], deps(page(), [{ role: "AXButton", label: "Submit", x: 50, y: 50, w: 80, h: 30 }]))).toMatchObject({ why: "turn_in" });
    for (const w of ["Submit", "Clicking Submit", "Press the Submit button", "Turning it in", "Submitting it"].slice(0, 3)) expect(await clickHeld({ x: 5, y: 5 }, [w], deps(page())), w).toMatchObject({ why: "turn_in" });
    expect(await clickHeld({ x: 5, y: 5 }, ["Clicking the answer box"], deps(page()))).toBeNull();
    expect(await clickHeld({ x: 5, y: 5 }, ["Clicking Submit"], deps(page({ url: "https://www.chessclub.org/join", title: "Join" })))).toBeNull();
    expect(await clickHeld({ x: 5, y: 5 }, ["Submit"], deps(null))).toBeNull(); // (not a browser)
  });
  it("Enter: not on a school page, but in the address bar it goes somewhere", async () => {
    expect(await keyHeld("enter", false, deps(page()))).toBe(true);
    expect(await keyHeld("enter", true, deps(page()))).toBe(false);
    expect(await keyHeld("enter", false, deps(page({ elements: [{ id: "t", tag: "textarea" }], focused: "t" })))).toBe(false);
    expect(await keyHeld("enter", false, deps(null))).toBe(false);
    expect([toAddress("cmd+l", false), toAddress("cmd+t", false), toAddress("cmd+v", true), toAddress("enter", true), toAddress("tab", true)]).toEqual([true, true, true, false, false]);
  });
});

describe("in Chrome, for real", () => {
  const pg = (label: string, o: any = {}) => ({ tabId: 1, url: "https://www.gradescope.com/courses/1/assignments/2", title: "HW 4", elements: [{ id: "e1", tag: "button", label, inView: true }, { id: "e2", tag: "input", type: "text", label: "Q1", inView: true }], total: 2, text: "HW 4", canvasHeavy: false, focused: "e2", scroll: { y: 0, max: 0 }, frame: { screenX: 0, screenY: 0, top: 0, zoom: 1 }, ...o });
  const go = (task = "finish my homework") => runWebTask(task, [], () => {}, () => false, async (k) => void h.keys.push(k));
  const did = () => h.ext.map((x) => x[0]).filter((c) => ["click", "type"].includes(c));
  const YES = "finish my homework\n(The student said yes, go ahead with what you asked about.)";
  beforeEach(() => ((h.ext = []), (h.keys = []), (h.web = []), (h.recipe = null)));
  it.each(["finish my homework", YES])("the turn-in button: never, and he says it's ready (%s)", async (task) => {
    h.page = pg("Submit Assignment");
    h.web = [[{ action: "click", id: "e1", say: "" }]];
    expect(await go(task)).toEqual({ status: "ask", text: TURN_IN_LINE });
    expect(did()).toEqual([]);
  });
  it("an <input type=submit>, whose word is its value", async () => {
    h.page = pg("", { elements: [{ id: "e1", tag: "input", type: "submit", label: "commit", value: "Submit", inView: true }] });
    h.web = [[{ action: "click", id: "e1", say: "" }]];
    expect((await go(YES)).text).toBe(TURN_IN_LINE);
    expect(did()).toEqual([]);
  });
  it.each(["finish my homework", YES])("Enter in an answer box: never (%s)", async (task) => {
    h.page = pg("Next");
    h.web = [[{ action: "key", keys: "enter", say: "" }]];
    expect((await go(task)).text).toBe(TURN_IN_LINE);
    expect(h.keys).toEqual([]);
  });
  it("Check: asked, then pressed after their yes", async () => {
    h.page = pg("Check");
    h.web = [[{ action: "click", id: "e1", say: "" }]];
    expect(await go()).toEqual({ status: "ask", text: TRY_LINE("Check") });
    expect(did()).toEqual([]);
    h.web = [[{ action: "click", id: "e1", say: "" }]];
    await go(YES);
    expect(did()).toEqual(["click"]);
  });
  it("answers, Next and Save draft still go", async () => {
    for (const b of ["Next", "Save Draft"]) {
      h.ext = [];
      h.page = pg(b);
      h.web = [[{ action: "type", id: "e2", text: "42", say: "" }, { action: "click", id: "e1", say: "" }]];
      expect((await go()).status).toBe("done");
      expect(did()).toEqual(["type", "click"]);
    }
  });
  it("nothing of the kind from memory either", async () => {
    h.page = pg("Submit Assignment");
    h.recipe = { recipe: { steps: [{ action: "click", el: { tag: "button", label: "Submit Assignment" } }] }, values: [] };
    await go(YES);
    h.recipe = { recipe: { steps: [{ action: "key", keys: "enter" }] }, values: [] };
    await go(YES);
    expect(did()).toEqual([]);
    expect(h.keys).toEqual([]);
  });
});
it("a school page by its name, and one that isn't", () => {
  expect(schoolPage("https://x.com", "Assignment 4")).toBe(true);
  expect(schoolPage("https://x.com", "Lease assignment form")).toBe(false);
});
it("every press he makes on the screen goes through the guard first", () => {
  const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const presses = [...main.matchAll(/^.*await (?:click|pressKeys)\((?!at\.x|dy|"|typeTarget|a\.direction)[^;]*;/gm)].map((m) => ({ line: m[0].trim(), before: main.slice(Math.max(0, m.index! - 900), m.index!) }));
  expect(presses.length).toBeGreaterThanOrEqual(4);
  for (const p of presses) expect(p.before, p.line).toMatch(/clickHeld\(|keyHeld\(/);
  expect(main).toMatch(/click: async \(at\) => \{[\s\S]{0,200}clickHeld\(at/);
});
it("more class sites, where a yes to Submit was enough before", () => {
  for (const u of ["https://www.myopenmath.com/assess2/?cid=1", "https://tcu.simnetonline.com/sa/assignments", "https://www.vhlcentral.com/sections/1/activities", "https://www.codio.com/x", "https://edstem.org/us/courses/1/lessons", "https://digital.wwnorton.com/smartwork"]) expect(turnsInGradedWork("Submit", u), u).toBe(true);
  for (const u of ["https://piazza.com/class/x", "https://edstem.org/us/courses/1/discussion"]) expect(turnsInGradedWork("Post", u), u).toBe(true);
  expect(turnsInGradedWork("Submit", "https://www.amazon.com/gp/cart")).toBe(false);
  expect(turnsInGradedWork("Next", "https://www.myopenmath.com/assess2/?cid=1")).toBe(false);
});
it("the last check and a grade-it press are asked first", () => {
  expect(usesATry("Final Check", "https://mylab.pearson.com/Student/PlayerHomework.aspx")).toBe(true);
  expect(usesATry("Grade Assignment", "https://ng.cengage.com/static/nb/ui/evo/index.html")).toBe(true);
  expect(usesATry("Grades", "https://d2l.tcu.edu/d2l/lms/grades")).toBe(false);
  expect(usesATry("Check", "https://www.amazon.com/")).toBe(false);
});
