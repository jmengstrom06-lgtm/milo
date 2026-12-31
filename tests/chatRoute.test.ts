// Which model a question in his chat goes to: real student lines, with typos and as they are heard, and what follows on them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatRoute, routed } from "../src/main/chatRoute";

type Kind = "big" | "small" | "starts"; // starts: the small one, with a way to pass it on
const kind = (talk: string[], w = {}): Kind => {
  const r = chatRoute(talk.map((content, i) => ({ role: (talk.length - i) % 2 ? "user" : "assistant", content })), w);
  return r.model === "smart" ? "big" : r.handoff ? "starts" : "small";
};
const ONE: [Kind, string[]][] = [
  ["small", [
    "hey milo", "yo", "sup", "how are you", "good morning milo!", "thanks!", "ok thanks so much", "tysm ur the best", "lol", "ok cool", "got it, thanks", "never mind", "who are you", "tell me a joke", "what time is it", "whats todays date", "gn",
    "what can you do", "how do I use Write Like Me", "is there a lecture listener", "how do i use aevos", "where is the lock in thing in this app",
    "what's due this week", "whats due tmrw and friday", "do i have any homework due tomorrow", "when is my bio exam", "is there anything due in the next 3 days", "am i caught up", "what does my week look like", "um hey milo what's due tonight", "do i have a quiz this week",
    "what does ubiquitous mean", "define laconic", "whats the definition of hegemony", "synonym for happy", "how do you spell bureaucracy", "what does quid pro quo mean", "whats another word for important",
  ]],
  ["starts", [
    "what is opportunity cost", "explain photosynthesis", "whats the difference between mitosis and meiosis", "wats teh diffrence between mitosis n meiosis", "why did rome fall", "why is the sky blue", "how does photosynthesis work", "describe the electoral college",
    "um hey so like what's the difference between a felony and a misdemeanor again", "can you explain what federalism is", "who was machiavelli", "give me 3 examples of irony", "examples of classical conditioning", "compare capitalism and socialism", "what caused world war 1",
    "what does the 14th amendment do", "what were the main themes of romanticism", "tell me about the reconstruction era", "explane operant conditioning", "in simple terms what is natural selection", "how did the cold war start", "list the branches of government", "what is supply and demand",
  ]],
  ["big", [
    "what's 15% of 240", "whats fifteen percent of two hundred", "what is 2+2", "12 times 9", "whats twelve times nine", "solve 3x + 5 = 20", "slove for x: 2x=8", "integrate x^2", "whats the intergral of x squared", "whats the derivitive of sin x", "prove the square root of 2 is irrational", "how many moles are in 12 grams of carbon",
    "convert 5 miles to km", "explain the central limit theorem", "what is a p-value", "explain standard deviation", "what is momentum", "what grade do i need on the final to get a B", "is 91 prime", "a car goes 60 mph for 2 hours how far does it go",
    "walk me through it step by step", "explain step by step how a bill becomes a law", "write a python function that reverses a string", "why does my for loop never end", "SELECT * FROM users; why is this slow", "help me with my homework", "teach me about the french revolution", "help me with question 4", "quiz me on chapter 3",
    "write an email to my professor about being sick", "write me a thesis statement on hamlet", "can you proofread this paragraph", "draft a cover letter", "rewrite this so it sounds better", "how do i cite a website in mla", "make me an outline for my history paper",
    "who won the super bowl", "whats the latest news on student loans", "who is the president of france", "what is the minimum wage in texas", "whats the weather tomorrow", "look up the population of dallas", "how much does chatgpt cost", "what are the library hours on campus",
    "should i take adderall to study", "i have a fever and my chest hurts", "can my landlord keep my deposit", "how should i pay off my credit card", "i got a speeding ticket what do i do", "i want to die", "im so stressed about finals",
    "that's wrong", "thats not right", "i don't get it", "i still dont understand", "are you sure", "this makes no sense", "you made a mistake", "do you think kant was right about lying", "should i major in finance or marketing", "which one is better for studying, notes or flashcards", "analyze the great gatsby in depth", "what is the best way to memorize terms",
    "what are the side effects of ibuprofen", "what is my class average", "what is the area of a circle", "what is a linked list",
    "why", "go on", "what about this one", "yes", "what is this", "remember that i like short answers", "make flashcards on the civil war", "how do i study for a big exam", "whats due and how should i plan my week", "what is on my econ exam", "add my lab report due friday",
    `is a virus alive ${"and I was reading this thing where they say it is and then again it isn't ".repeat(3)}`,
  ]],
];
const AFTER: [Kind, string[]][] = [
  ["big", ["solve 3x + 5 = 20", "Take 5 away, then divide: x = 5.", "why"]],
  ["big", ["solve 3x + 5 = 20", "x is five.", "why", "Because both sides stay the same.", "ok but why does that work"]],
  ["big", ["write me a thesis on hamlet", "Hamlet waits because he doubts.", "make it shorter"]],
  ["big", ["what is opportunity cost", "It is what you give up. $OC = A - B$", "how come"]],
  ["big", ["what is opportunity cost", "What you give up.", "that's wrong"]],
  ["big", ["what is opportunity cost", "What you give up.", "i dont get it"]],
  ["big", ["whats 15% of 240", "36. Want me to show the work?", "yes"]],
  ["big", ["whats 15% of 240", "It is thirty six.", "what about 20%"]],
  ["big", ["explain a z-score", "How far from the mean.", "give me an example"]],
  ["starts", ["what is opportunity cost", "What you give up.", "why"]],
  ["starts", ["what is opportunity cost", "What you give up.", "can you give me an example"]],
  ["starts", ["why did rome fall", "Many reasons.", "wait what does that mean"]],
  ["starts", ["why did rome fall", "Many reasons. Want the main ones?", "yes please"]],
  ["starts", ["why did rome fall", "Many reasons. Want the main ones?", "ok"]],
  ["starts", ["explain mitosis", "One cell becomes two.", "what about meiosis"]],
  ["starts", ["explain mitosis", "One cell becomes two.", "explain it simpler"]],
  ["small", ["solve 3x + 5 = 20", "x is five.", "ok thanks"]],
  ["small", ["explain mitosis", "One cell becomes two.", "ok cool"]],
];
afterEach(() => vi.unstubAllEnvs());

describe("which model answers", () => {
  it.each(ONE.flatMap(([k, l]) => l.map((s) => [k, s] as const)))("%s: %s", (k, s) => expect(kind([s])).toBe(k));
  it.each(AFTER.map(([k, l]) => [k, l.at(-1)!, l] as const))("after what came before, %s: %s", (k, _s, l) => expect(kind(l)).toBe(k));
  it("the table is long enough to mean something", () => expect(ONE.flatMap(([, l]) => l).length + AFTER.length).toBeGreaterThan(150));
  it("files, pictures, a homework button and a lesson are always the big one's; their work and pictures keep his deepest thinking", () => {
    expect(kind(["thanks"], { files: true })).toBe("big");
    expect(chatRoute([{ role: "user", content: "hi" }], { files: true, pictures: true }).effort).toBe("high");
    expect(chatRoute([{ role: "user", content: "Teach me this" }], { homework: true }).effort).toBe("high");
    expect(kind(['(We\'re working on "Mitosis" on my screen.) what is a cell'])).toBe("big");
  });
  it("a class made of numbers makes an idea the big one's, another class doesn't", () => {
    expect(kind(["what is a residual (for Elementary Statistics)"])).toBe("big");
    expect(kind(["what is an alibi (for Introduction to Criminal Justice)"])).toBe("starts");
  });
  it("off with its switch; with no way to pass it on, ideas are the big one's", () => {
    const ask = (content: string) => [{ role: "user", content }];
    vi.stubEnv("MILO_SAVE_HANDOFF", "0");
    expect(routed(ask("what is federalism"))).toMatchObject({ model: "smart", handoff: false });
    expect(routed(ask("thanks"))).toMatchObject({ model: "fast", effort: "low" });
    vi.stubEnv("MILO_SAVE_ROUTE", "0");
    expect(routed(ask("thanks"))).toBeNull();
  });
});
