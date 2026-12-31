// What the phone sends for a question (mobile/src/core/milo.ts): the small model first where it is safe, a way to pass it on that is
// never seen, and the same bytes before the newest question every time. Against the stand-in server.
import vm from "node:vm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { newWorld, phone, signIn, until, type Phone } from "../mobile/test/phone";
// @ts-ignore (plain JavaScript, so it runs with nothing installed)
import { serve } from "../mobile/test/serve.mjs";

let S: any, phones: Phone[] = [];
beforeEach(async () => void (S = await serve()));
afterEach(async () => { for (const p of phones) p.kill(); phones = []; await S.close(); });
const maya = async (env: Record<string, string> = {}) => { const p = await phone(S.url, newWorld(), env); phones.push(p); await signIn(p, "maya@tcu.edu"); p.core.account.setName("Maya"); p.core.account.consent(true); return p; };
const texts = (p: Phone, id: string) => p.core.chats.use().find((c) => c.id === id)!.messages.map((m) => m.text);
const TOOL = "ask_the_strong_model", say = (text: string) => ({ type: "text", text }), use = (name: string, input = {}) => ({ type: "tool_use", id: `t_${name}`, name, input });
const who = () => S.bodies.map((b: any) => (/haiku/.test(b.model) ? "small" : "big")), names = (b: any) => b.tools.map((t: any) => t.name);
/** As the cache sees it: every block in order without its mark, and where the marks are. */
const seen = (b: any) => {
  const l = [...b.tools.map((t: any) => ["tool", t]), ...b.system.map((x: any) => ["system", x]), ...b.messages.flatMap((m: any) => (typeof m.content === "string" ? [say(m.content)] : m.content).map((x: any) => [m.role, x]))];
  return { blocks: l.map(([r, { cache_control: _c, ...x }]) => JSON.stringify([r, x])), marks: l.flatMap(([, x], i) => (x.cache_control ? [i] : [])) };
};
const later = (p: Phone) => vm.runInContext("(() => { const R = Date; globalThis.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + 90000); } static now() { return R.now() + 90000; } }; })()", p.g);

it.each([["talk", undefined], ["with a file", [{ uri: "data:text/plain,Supply%20goes%20up", name: "a.txt" }]]] as const)("two questions a minute apart are the same bytes up to the turn before: %s", async (_n, files) => {
  const p = await maya();
  p.core.classes.add("Statistics", "MATH 10043");
  S.ai = () => [say("x is two.")];
  await p.core.chats.send({ text: "tell me about supply lines" }).done; // (another chat, whose note changes with the words of the question)
  const r = p.core.chats.send({ text: "solve x + 1 = 3", files: files as any });
  await r.done;
  const ask = (text: string) => p.core.chats.send({ chatId: r.chatId, text }).done;
  await ask("solve x + 2 = 9, what's due");
  later(p);
  await ask("solve x + 3 = 5 about supply");
  const [one, two] = S.bodies.slice(-2), a = seen(one), b = seen(two), upTo = a.marks.at(-1)! + 1;
  expect(upTo).toBeGreaterThan(one.tools.length + 2);
  expect(b.blocks.slice(0, upTo)).toEqual(a.blocks.slice(0, upTo));
  expect([a.marks.length, b.marks.length]).toEqual(files ? [4, 4] : [3, 3]);
  const last = two.messages.at(-1).content;
  expect(last.map((x: any) => x.text.slice(0, 11))).toEqual(["<app_notes>", "solve x + 3"]);
  expect(last[0].text).toMatch(/It is [\s\S]*Their classes: Statistics[\s\S]*supply lines/);
  expect(last[0].text).not.toBe(one.messages.at(-1).content[0].text);
  expect(two.system[0].text).not.toMatch(/Maya|It is \w+day/);
  expect(two.system[1].text).toContain("Maya");
  if (files) expect(two.messages[0].content[0]).toMatchObject({ text: expect.stringContaining("Supply goes up"), cache_control: { type: "ephemeral" } });
  expect(texts(p, r.chatId).join()).not.toMatch(/app_notes/); // (never kept in the chat)
});

it("small talk and ideas: the small model without a web search; only an idea has the way out", async () => {
  const p = await maya();
  S.ai = () => [say("Sure thing.")];
  for (const text of ["thanks", "what is federalism", "who won the super bowl"]) await p.core.chats.send({ text }).done;
  expect(who()).toEqual(["small", "small", "big"]);
  expect(S.bodies.map((b: any) => [b.max_tokens, b.output_config.effort, names(b).includes("web_search"), names(b).includes(TOOL), names(b).includes("make_file")])).toEqual([[1500, "low", false, false, true], [1500, "medium", false, true, true], [6000, "medium", true, false, true]]);
  expect(JSON.stringify(S.bodies.slice(0, 2))).not.toMatch(/"type":"image"|web_search_2025/);
});

it("he passes it on before a word: nothing of it is shown, no step, and the big one has the same talk", async () => {
  const p = await maya(), seenLive: string[] = [];
  S.ai = (b: any) => (/haiku/.test(b.model) ? [say("Let me check."), use(TOOL)] : [say("Power is shared between two levels of government.")]);
  S.delay = 15;
  const r = p.core.chats.send({ text: "what is federalism" });
  const t = setInterval(() => { const l = p.core.chats.useLive(r.chatId); if (l) seenLive.push(l.words, ...l.steps.map((s) => s.text)); }, 3);
  expect(await r.done).toEqual({ ok: true });
  clearInterval(t);
  expect(who()).toEqual(["small", "big"]);
  expect(texts(p, r.chatId)).toEqual(["what is federalism", "Power is shared between two levels of government."]);
  expect(seenLive.join(" ")).not.toMatch(/check|Working/);
  expect(names(S.bodies[1])).not.toContain(TOOL);
  expect(names(S.bodies[1])).toContain("web_search");
  expect(S.bodies[1].messages).toEqual(S.bodies[0].messages);
});

it("another tool of his is a normal turn; next to it, or in the turn after, the question goes on with what that tool said, on the same list of tools", async () => {
  for (const both of [true, false]) {
    const p = await maya();
    S.bodies.length = 0;
    let n = 0;
    S.ai = (b: any) => (/sonnet/.test(b.model) ? [say("You talked about it once.")] : ++n === 1 ? [{ type: "thinking", thinking: "hm", signature: "s" }, say("Let me look."), use("search_their_things", { words: "federalism" }), ...(both ? [use(TOOL)] : [])] : [use(TOOL)]);
    const r = p.core.chats.send({ text: "what is federalism" });
    expect(await r.done).toEqual({ ok: true });
    expect(who()).toEqual(both ? ["small", "big"] : ["small", "small", "big"]);
    if (!both) expect(JSON.stringify(S.bodies[1].tools)).toBe(JSON.stringify(S.bodies[0].tools)); // (his thinking goes back with it: the list may not change)
    const l = S.bodies.at(-1).messages, asked = l.at(-2).content.filter((x: any) => x.type === "tool_use").map((x: any) => x.id);
    expect(l.at(-1).content.map((x: any) => x.tool_use_id)).toEqual(asked); // (every call has its answer, or the service refuses it all)
    expect(asked).toHaveLength(both ? 2 : 1);
    expect(JSON.stringify(l)).not.toContain('"thinking"'); // (the big one has other tools: the service can refuse the small one's thinking there)
    expect(texts(p, r.chatId).at(-1)).toMatch(/You talked about it once\.$/);
  }
});

it("he passes it on after words were shown: the big one's answer takes their place, also in the chat", async () => {
  const p = await maya(), seenLive: string[] = [], long = "Good question, and a fair one to ask here. Let me hand this one to a stronger model, because it has a few parts that I want to be sure are right before you use them for anything at all.";
  S.ai = async (b: any) => (/haiku/.test(b.model) ? [say(long), use(TOOL)] : (await new Promise((r) => setTimeout(r, 60)), [say("Shared power.")]));
  const r = p.core.chats.send({ text: "what is federalism" }), t = setInterval(() => seenLive.push(p.core.chats.useLive(r.chatId)?.words ?? ""), 2);
  expect(await r.done).toEqual({ ok: true });
  clearInterval(t);
  expect([who(), texts(p, r.chatId)]).toEqual([["small", "big"], ["what is federalism", "Shared power."]]);
  expect(seenLive.filter((w) => /stronger model/.test(w) && /Shared/.test(w))).toEqual([]);
  // the big one fails as well: his first words are not kept as if they were an answer
  S.ai = (b: any) => (/haiku/.test(b.model) ? [say(long), use(TOOL)] : 529);
  const q = p.core.chats.send({ text: "what is federalism" });
  expect((await q.done).ok).toBe(false);
  expect(texts(p, q.chatId)).toEqual(["what is federalism"]);
});

it("a failure before a word goes to the big one", async () => {
  const p = await maya();
  S.ai = (b: any) => (/haiku/.test(b.model) ? 529 : [say("Yes.")]);
  const q = p.core.chats.send({ text: "what is federalism" });
  expect(await q.done).toEqual({ ok: true });
  expect(texts(p, q.chatId)).toEqual(["what is federalism", "Yes."]);
});

it("the label says what it is: the server never lets the small model do a job of these", async () => {
  const p = await maya(), file = [{ uri: "data:text/plain,Quiz%203", name: "a.txt" }];
  S.ai = () => [say("Okay.")];
  await p.core.chats.send({ text: "thanks" }).done;
  await p.core.chats.send({ text: "2 + 2", how: "teach" }).done;
  await p.core.chats.send({ text: "", how: "do", files: file }).done;
  await p.core.chats.send({ text: "what is this", files: file }).done;
  await p.core.chats.send({ text: "write my reflection on sleep" }).done;
  expect(S.whats.filter((b: any) => b.stream).map((b: any) => b.what)).toEqual(["chat", "homework", "homework", "files", "paper"]);
});

it("Stop in either half: nothing more is asked", async () => {
  const p = await maya(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  for (const half of [1, 2]) {
    S.bodies.length = 0;
    S.ai = async (b: any) => { if (/haiku/.test(b.model) && half === 2) return [use(TOOL)]; await wait(250); return half === 1 ? [use(TOOL)] : [say("late words")]; };
    const r = p.core.chats.send({ text: "what is federalism" });
    await until(() => S.bodies.length === half);
    p.core.chats.stop(r.chatId);
    expect(await r.done).toEqual({ ok: false, text: "Stopped." });
    await wait(300);
    expect(S.bodies).toHaveLength(half);
    expect(texts(p, r.chatId)).toEqual(["what is federalism"]);
  }
});

it("switched off, it is as before: the time in his rules, the question alone, web search on every one", async () => {
  const p = await maya({ MILO_SAVE: "0" });
  S.ai = () => [say("Okay.")];
  await p.core.chats.send({ text: "what is federalism" }).done;
  const b = S.bodies[0];
  expect(b).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 1500, messages: [{ role: "user", content: "what is federalism" }] });
  expect(b.output_config).toBeUndefined();
  expect(names(b)[0]).toBe("web_search");
  expect(names(b)).not.toContain(TOOL);
  expect(b.system[1].text).toMatch(/^It is \w+day/);
});
