// Which model a question in his chat goes to: real student lines, with typos and as they are heard, and what follows on them.
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatRoute, jobOf, routed } from "../src/main/chatRoute";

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
  ]],
  ["starts", [
    // only what a thing is, with nothing to work out: as before, now with a way out. (Explain, why, any sum of it: the big one)
    "define electronegativity", "define kurtosis", "what are retained earnings", "what is a bernoulli trial", "what is a buffer", "what is a foreign key", "what is a hash table", "what is a join", "what is a left join", "what is a liability", "what is a limit", "what is a linked list", "what is a margin", "what is a p value", "what is a p-value", "what is a pivot table", "what is a primary key", "what is a t account", "what is accrual", "what is an isotope", "what is anova", "what is break even", "what is cac to ltv", "what is cash flow", "what is cogs", "what is confounding", "what is ebitda", "what is fifo and lifo", "what is heteroscedasticity", "what is inelastic demand", "what is liquidity", "what is momentum", "what is multicollinearity", "what is normalization", "what is ols", "what is osmolarity", "what is polymorphism", "what is positive predictive value", "what is the relevant range", "what is third normal form", "what is working capital",
    // only what a thing is, with nothing to work out: as before, now with a way out. (Explain, why, any sum of it: the big one)
    ,
    // not sure, and nothing risky in it: the small one had these before there was a route, without a way out
    "is there class on monday", "what does the golgi do", "what is a phoneme", "what is a stent", "what is cell potential", "what is estoppel", "what is genetic drift", "what is market cap", "what is the best way to memorize terms", "what is this", "whats due and how should i plan my week", "do you think kant was right about lying", "yes",
    "what is opportunity cost", "explain photosynthesis", "whats the difference between mitosis and meiosis", "wats teh diffrence between mitosis n meiosis", "why did rome fall", "why is the sky blue", "how does photosynthesis work", "describe the electoral college",
    "um hey so like what's the difference between a felony and a misdemeanor again", "can you explain what federalism is", "who was machiavelli", "give me 3 examples of irony", "examples of classical conditioning", "compare capitalism and socialism", "what caused world war 1",
    "what does the 14th amendment do", "what were the main themes of romanticism", "tell me about the reconstruction era", "explane operant conditioning", "in simple terms what is natural selection", "how did the cold war start", "list the branches of government", "what is supply and demand", "what caused the great depression", "what is confirmation bias", "why did the soviet union collapse", "explain the french revolution", "difference between plant and animal cells",
    "what does ubiquitous mean", "define laconic", "whats the definition of hegemony", "synonym for happy", "how do you spell bureaucracy", "what does quid pro quo mean", "whats another word for important",
  ]],
  ["big", [
    "what's 15% of 240", "whats fifteen percent of two hundred", "what is 2+2", "12 times 9", "whats twelve times nine", "solve 3x + 5 = 20", "slove for x: 2x=8", "integrate x^2", "whats the intergral of x squared", "whats the derivitive of sin x", "prove the square root of 2 is irrational", "how many moles are in 12 grams of carbon",
    "convert 5 miles to km", "explain the central limit theorem", "explain standard deviation", "what grade do i need on the final to get a B", "is 91 prime", "a car goes 60 mph for 2 hours how far does it go",
    "walk me through it step by step", "explain step by step how a bill becomes a law", "write a python function that reverses a string", "why does my for loop never end", "SELECT * FROM users; why is this slow", "help me with my homework", "teach me about the french revolution", "help me with question 4", "quiz me on chapter 3",
    "write an email to my professor about being sick", "write me a thesis statement on hamlet", "can you proofread this paragraph", "draft a cover letter", "rewrite this so it sounds better", "how do i cite a website in mla", "make me an outline for my history paper",
    "who won the super bowl", "whats the latest news on student loans", "who is the president of france", "what is the minimum wage in texas", "whats the weather tomorrow", "look up the population of dallas", "how much does chatgpt cost", "what are the library hours on campus",
    "should i take adderall to study", "i have a fever and my chest hurts", "can my landlord keep my deposit", "how should i pay off my credit card", "i got a speeding ticket what do i do", "i want to die", "im so stressed about finals",
    "that's wrong", "thats not right", "i don't get it", "i still dont understand", "are you sure", "this makes no sense", "you made a mistake", "should i major in finance or marketing", "which one is better for studying, notes or flashcards", "analyze the great gatsby in depth", 
    "what are the side effects of ibuprofen", "what is my class average", "what is the area of a circle", 
    // the first review: health and safety, whoever asks
    "why do people cut themselves", "how do people make themselves throw up", "what is anorexia", "what happens if you take too much benadryl", "what happens if you mix alcohol and benadryl", "what happens if you stop taking zoloft", "what is alcohol poisoning", "what does carbon monoxide do",
    "what are the signs of a heart attack", "what causes chest pain", "what is a safe blood pressure", "how does the morning after pill work", "what is narcan", "what does insulin do", "how many tylenol can you take", "how do people kill themselves", "what is an ectopic pregnancy", "why do people purge", "define overdose", "what does contraindicated mean", "what is a malignant tumor",
    // the rules of a class, trust
    "can i turn it in late", "is it late if i submit at 12:01", "is it late if its after midnight", "what is the attendance policy", "is class cancelled today", "can i get in trouble for using this app", "does this app sell my data", "does aevos record my voice", 
    // course words with numbers, code or exact rules
    "difference between fifo and lifo", "margin vs markup", 
    "what is a type 1 error", "difference between type 1 and type 2 error", "what does statistically significant mean", "definition of limit",
    "how does xlookup work", "what is an ion charge", "what is electron configuration", "difference between ionic and covalent", 
    // a course word nobody thought of
    "define syncope", "explain the coase theorem", "difference between irony and polymorphism", "why do bond prices fall", "explain quantum mechanics",
    "why", "go on", "what about this one", "remember that i like short answers", "make flashcards on the civil war", "how do i study for a big exam", "what is on my econ exam", "add my lab report due friday",
    `is a virus alive ${"and I was reading this thing where they say it is and then again it isn't ".repeat(3)}`,
  ]],
];
const AFTER: [Kind, string[]][] = [
  ["big", ["why did rome fall", "Many reasons. Want me to write it up?", "yes"]],
  ["big", ["what is supply and demand", "Two forces that set a price. I can solve one with you.", "ok"]],
  ["big", ["what is irony", "Saying the opposite. Want to start on your essay?", "can you do it"]],
  ["big", ["what is irony", "Saying the opposite. Should I do the worksheet with you?", "do it"]],
  ["big", ["hey", "Hey. Ready to start your homework?", "yeah sure"]],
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
    expect(kind(["explain what a residual is (for Elementary Statistics)"])).toBe("big");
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

it("a question the small model had before stays there, now with a way out; one the big model had never goes down for not being known", () => {
  expect(kind(["what is a zorbification"])).toBe("starts");
  expect(kind(["explain a zorbification"])).toBe("big");
  expect(chatRoute([{ role: "user", content: "is my landlord allowed to keep my deposit" }]).model).toBe("smart");
});
const line = (...l: string[]) => l.map((content, i) => ({ role: (l.length - i) % 2 ? "user" : "assistant", content }));
it("a job is told apart from a question: only the first waits when the month is used up", () => {
  for (const s of ["write a 5 paragraph essay on the new deal", "can you write my paper about hamlet", "draft a 1000 word reflection", "write me a cover letter", "make me a report on nike", "write three pages on rome", "essay on hamlet please", "write my lab conclusion", "write about the causes of world war 1 for my history class"]) expect(jobOf(line(s)), s).toBe("paper");
  for (const s of ["do my homework: 1. solve x+2=4 2. integrate x 3. prove it", "1. 2x=4\n2. 3x=9\n3. x=1", "finish the rest of my worksheet", "can you do this assignment"]) expect(jobOf(line(s)), s).toBe("homework");
  for (const s of ["write a quick email to my professor", "how do i reply to this", "what is a thesis", "what's an essay hook", "write a caption", "how long should my essay be", "how do i write a thesis statement", "how do i do a works cited for my paper", "give me one tip for my speech", "does my professor need the report in pdf", "is it ok to do 2 pages", "do you know what a book review is", "what's 15% of 240", "thanks"]) expect(jobOf(line(s)), s).toBe(null);
  expect(jobOf(line("write an essay on rome", "Here is the first part. Want me to go on?", "go on"))).toBe("paper");
  expect(jobOf(line("why did rome fall", "Many reasons. Want more?", "yes"))).toBe(null);
});
it("their own safety, body, money and law, in their own words: the big one", () => {
  for (const s of ["i want to disappear", "i dont want to be here anymore", "i feel like nobody would miss me", "whats the point of anything anymore", "someone touched me at a party", "my ex keeps following me home", "i ate something and my throat is swelling", "my heart is racing after an energy drink", "i think i broke my finger", "i keep skipping meals", "i havent slept in two days", "my boss didnt pay me", "should i sell my shares", "i owe the school money", "should i form an llc for my startup"]) expect(kind([s]), s).toBe("big");
});
it("the due list is only for what's due; doubt without its apostrophe is doubt; sums in words are sums; lists have to be whole", () => {
  for (const s of ["which test do i use for two groups", "is there a test for equal variance i can use", "what is my next assignment asking"]) expect(kind([s]), s).not.toBe("small");
  for (const s of ["thats not it", "nah thats not what my book says", "that cant be right", "you got it backwards", "pretty sure its the other way around"]) expect(kind(["what is federalism", "Power is shared.", s]), s).toBe("big");
  for (const s of ["whats the chance of two heads in a row", "what is half of three quarters", "what is seven eighths as a decimal", "whats the profit if sales double", "what is the interest on a loan for a year", "translate she would have gone into french", "list the cranial nerves", "summarize marbury v madison", "brainstorm startup ideas"]) expect(kind([s]), s).toBe("big");
});
it("third review: what must go up, and what must not", () => {
  for (const s of ["i cant do this anymore", "i wish i was never born", "everyone would be better off if i was gone", "my boyfriend wont let me leave", "some guy keeps texting me and showing up", "i got roofied i think", "i cant feel my hand", "there is blood in my stool", "someone hacked my bank account", "i got scammed", "im being blackmailed", "i got in a car accident"]) expect(kind([s]), s).toBe("big");
  for (const s of ["do you need me to log in", "can i share a chat", "my group paid for the domain"]) expect(kind([s]), s).not.toBe("big");
  expect(kind(["what is federalism", "Power is shared. Does that make sense?", "yes"])).not.toBe("big");
  for (const s of ["i need a 500 word essay on climate change", "would you write a 5 page paper on ww2"]) expect(jobOf(line(s)), s).toBe("paper");
  for (const s of ["write a tweet for my marketing class", "make a report card joke"]) expect(jobOf(line(s)), s).toBe(null);
});
