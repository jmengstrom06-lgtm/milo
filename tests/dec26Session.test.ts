// What went wrong in Jake's session of Dec 26, 11:25 to 11:38 pm (from its log), each as a test.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatbotSend, needsYes, turnsInGradedWork } from "../src/main/commit";
import { plan } from "../src/main/quick";
import { appRoad } from "../src/main/taskLoop";
import { parse } from "../src/renderer/commands";
import { Ears, TALK_MAX_MS } from "../src/renderer/ears";
import { roomTalk } from "../src/renderer/micPolicy";

const app = readFileSync(new URL("../src/renderer/App.tsx", import.meta.url), "utf8");
const body = (from: string, to: string) => {
  const i = app.indexOf(from);
  expect(i, from).toBeGreaterThan(0);
  return app.slice(i, app.indexOf(to, i));
};

describe("the mic", () => {
  afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));
  it("Cancel on the card closes it", () => expect(body("function cancelPending() {", "\n  }\n")).toContain('closeTalk("cancelled")'));
  it("a typed request never opens it by itself", () => {
    expect(body("const listen = useCallback(", "Push-to-talk beats hands-free")).toContain("if (auto && micNotAsked()) return");
    expect(body('const waitForAnswer = (hint = "say yes or no") => {', "answerUntil.current = Date.now()")).toContain("if (micNotAsked()) return");
    expect(body("routeRef.current = (raw: string, spoken = true) => {", "startProgress(raw)")).toContain("typedAsk.current = true");
  });
  it("one press doesn't last while the room keeps talking: after a minute the next line is the last", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { milo: { fluxClose: vi.fn(), wakeReset: vi.fn() } });
    const e = new Ears() as unknown as { mode: string; open: () => Promise<void>; close: () => Promise<void>; setMode(m: string, o?: object): Promise<void>; finishSmart(t: string, f: boolean): void; onTranscript: unknown; speech: Float32Array[] };
    e.open = async () => {};
    e.close = async () => {};
    const heard = vi.fn(), states: string[] = [];
    (e as unknown as { onState: unknown }).onState = (s: string) => states.push(s);
    e.onTranscript = heard;
    await e.setMode("once", { auto: false });
    vi.advanceTimersByTime(30_000);
    e.finishSmart("first request", false);
    expect(e.mode).toBe("once"); // still a normal follow-up
    vi.advanceTimersByTime(TALK_MAX_MS);
    e.finishSmart("somebody else talking", false);
    expect(e.mode).toBe("off");
    await vi.runAllTimersAsync();
    expect(states.slice(-2)).toEqual(["timeout", "off"]); // never left looking on
    expect((e as unknown as { timeUp: boolean }).timeUp).toBe(true);
    expect(heard).toHaveBeenCalledTimes(2); // the line itself is never lost
  });
  it("every way of stopping it keeps it off, and his old question dies when they move on", () => {
    expect(body("const micOff = async (why: string) => {", "hush();")).toContain("micStopped.current = true");
    expect(body("window.milo.pause.onChange((p) => {", "setHandsFree(false)")).toContain("micStopped.current = true");
    expect(app).toContain('if (intent.kind !== "yes" && intent.kind !== "no") pendingTask.current = null;');
  });
  it("two people talking is not an order", () => {
    expect(roomTalk("But then there's things like the tool. So, like, if there's a problem, you can, like like, if there's a math problem -- That's nice. -- you'll go, like, look here. He said he's still listening to me. And then it'll solve whatever in that or the entire screen.")).toBe(true);
    for (const t of ["Do problem 37 and show me each step -- wait, 38 -- please", "Write me a paper about the causes of the first world war with five sources in MLA and make it about four pages long and put the counter argument in the third paragraph and keep it simple because my professor hates long words"]) expect(roomTalk(t), t).toBe(false);
  });
});
describe("“It's all filled in. Want me to send it?”", () => {
  const ask = (t: string, pendingAsk: boolean | string = "It's all filled in. Want me to send it?") => parse(t, { inLesson: false, awaitingAnswer: false, pendingAsk } as never).kind;
  it("send is a yes, only while he is asking", () => {
    for (const t of ["send", "send it", "Yes send it", "just send it", "send it now", "yes"]) expect(ask(t), t).toBe("yes");
    expect(ask("send", false)).not.toBe("yes");
    for (const t of ["send mom an email", "don't send it", "no", "add a slide", "save my grades", "save this", "save it", "click it", "submit", "add this", "send this please"]) expect(ask(t), t).not.toBe("yes");
  });
  it("telling ChatGPT what he asked needs no second yes; everything else still does", () => {
    const t = "have it make me an image of pizza\n(Already done: Opened the ChatGPT app)";
    expect(chatbotSend("Send", "https://chatgpt.com/", t)).toBe(true);
    expect(chatbotSend("Send prompt", "https://chatgpt.com/c/1", t)).toBe(true);
    for (const [l, u, k] of [["Send", "https://mail.google.com/x", t], ["Send", "https://chatgpt.com.evil.org/", t], ["Send", "https://chatgpt.com/", "email my professor"], ["Send feedback", "https://chatgpt.com/", t], ["Delete", "https://chatgpt.com/", t], ["Submit", "https://tcu.brightspace.com/d2l/", t]] as const) expect(chatbotSend(l, u, k), `${l} ${u}`).toBe(false);
    expect(needsYes("Send", "https://mail.google.com/")).toBe("send");
    expect(turnsInGradedWork("Submit", "https://tcu.brightspace.com/d2l/")).toBe(true);
  });
});
describe("apps", () => {
  it("“open ChatGPT as an application” opens the app", () => {
    for (const t of ["Open ChatGPT as an application.", "open chatgpt in its own app", "launch spotify as a desktop app"]) expect(plan(t).steps[0], t).toMatchObject({ kind: "app" });
    expect(plan("Open ChatGPT as an application.").rest).toBeNull();
    for (const t of ["open my essay in the app", "open the link as an app", "open notes and write hello in the app"]) expect(JSON.stringify(plan(t)), t).not.toMatch(/(?:essay|link|hello) app/i);
  });
  it("what the Mac app just opened for is done in that app, not again in Chrome", () => {
    expect(appRoad("have it make me an image of pizza\n(Already done: Opened the ChatGPT app)")).toBe("ChatGPT");
    expect(appRoad("search for bonds\n(Already done: Opened the Google Chrome app)")).toBeNull();
    expect(appRoad("go to espn.com\n(Already done: Opened the ChatGPT app)")).toBeNull();
    expect(appRoad("have it make me an image")).toBeNull();
    for (const [t, a] of [["check my gmail", "Slack"], ["go to my d2l", "Notes"], ["search amazon", "Spotify"], ["open canvas and check grades", "Notes"]]) expect(appRoad(`${t}\n(Already done: Opened the ${a} app)`), t).toBeNull();
    expect(appRoad("ask chat gpt for a poem\n(Already done: Opened the ChatGPT app)")).toBe("ChatGPT");
  });
});
describe("Snap and Solve", () => {
  it("solves what is in the box, and Cancel brings Home base back", () => {
    expect(body("const areaPicked = (b: MiloRect) => {", "setOffer({")).toMatch(/if \(solve\) return void look\("do", "Solve what is in the box/);
    expect(body("{picking && <AreaPicker", "/>}")).toContain("window.milo.home.open()");
    expect(body("if (PICK_AREA.test(text.trim())) {", "return;")).toContain("progress.current.answered()");
  });
});
