// What counts as "make me a file", in a student's own words, and what doesn't.
import { describe, expect, it } from "vitest";
import { anotherOne, answerTo, asksIt, changesFile, changesIt, fileAsk, forMaker, stopsIt, undoesIt, whatFor } from "../src/renderer/makeAsk";
const LINE = "can you create me a google doc inside this chat so i can access it from here - inside the doc i want a research article in mla format on why fortnite is the best game ever made";

describe("Jake's chat of Dec 28, word for word", () => {
  const w = { ask: fileAsk("can you create me a file ?")!, at: Date.now() };
  it("a bare file: one question", () => {
    expect(w.ask).toMatchObject({ bare: true, open: true });
    expect(whatFor(w.ask)).toMatch(/^Sure\. What should it be/);
  });
  it("said where it should be: that is where it is, and the question stands", () => expect(answerTo(w, "i want it made inside the chat")).toHaveProperty("again"));
  it("the long line is a paper to write, not one to edit", () => {
    expect(fileAsk(LINE)).toMatchObject({ what: "doc", kind: "research article", google: true, bare: false, from: false });
    expect(fileAsk(LINE)!.text).not.toMatch(/inside this chat|access it/);
    expect(answerTo(w, LINE)).toMatchObject({ ask: { kind: "research article", bare: false } });
    expect(changesIt(LINE)).toBe(false);
  });
});
describe("things to make", () => {
  it.each([
    ["make me a slideshow on the french revolution", "slides", "slides"], ["create a 10 slide powerpoint about supply and demand", "slides", "slides"], ["i need slides for my bio presentation on mitosis", "slides", "slides"],
    ["make me a biology presentation", "slides", "slides"], ["a slideshow about photosynthesis", "slides", "slides"], ["could you put together a pitch deck for ringside", "slides", "slides"],
    ["make a poster for my psych study on sleep", "slides", "poster"], ["design a flyer for my club's bake sale", "slides", "flyer"],
    ["write me an essay on climate change", "doc", "essay"], ["write a 5 page paper in APA on social media and anxiety with 6 sources", "doc", "paper"], ["I have to write a paper on the Cold War", "doc", "paper"],
    ["make me a resume for a marketing internship", "doc", "resume"], ["write a cover letter for a finance internship at Goldman", "doc", "cover letter"], ["write a lab report on the pendulum lab", "doc", "lab report"],
    ["write a speech about failure", "doc", "speech"], ["make a SWOT analysis of Nike", "doc", "swot analysis"], ["write a group contract for our project", "doc", "contract"], ["write a book report on 1984", "doc", "book report"],
    ["make a spreadsheet to track my spending", "sheet", "spreadsheet"], ["create a monthly budget in excel", "sheet", "spreadsheet"], ["make a gpa calculator in excel", "sheet", "spreadsheet"],
    ["write a python script that counts words in a file", "code", "code"], ["make a study guide as a pdf for chapter 4", "doc", "study guide"],
  ])("%s", (t, what, kind) => expect(fileAsk(t)).toMatchObject({ what, kind, bare: false }));
  it.each(["make a presentation", "write my essay", "write me a resume", "make me a word document", "can you make a powerpoint?", "help me write a personal statement"])("asks once: %s", (t) => expect(fileAsk(t)).toMatchObject({ bare: true }));
  it.each([["turn this into slides", "slides"], ["turn my notes into a paper", "doc"], ["convert this to pdf", "doc"], ["make it a powerpoint", "slides"], ["create a pdf of my notes", "doc"], ["make slides from this pdf", "slides"]])("from what is there: %s", (t, what) => expect(fileAsk(t)).toMatchObject({ what, from: true, bare: false }));
});
describe("things that belong elsewhere", () => {
  it.each(["how do i write a lab report", "what is a research paper", "make me flashcards on bio", "make a study guide for chapter 4", "draw a diagram of a cell", "fix the grammar in my paper", "write an email to my professor", "do my discussion post for psych", "open my last sketch", "what's due this week", "make a note that i have a flight", "make a quiz on chapter 3", "make a plan for my exam", "build me a timer app", "start my bio homework", "start my essay", "graph y=x^2", "summarize this article", "do some research on tesla", "make it shorter", "don't write the paper", "make 5 practice problems on derivatives", "create a new chat in stats", "is my paper good", "make my paper better", ""])("%s", (t) => expect(fileAsk(t)).toBeNull());
  it.each(["do the worksheet", "give me the answers to the worksheet", "i need 5 scholarly articles on sleep", "find me peer reviewed sources on sleep", "give me a brief explanation of osmosis", "i need my syllabus", "i need the slides from class", "i want my paper to sound better", "essay due date friday", "give me essay topics on world war 2", "i need my resume reviewed", "get my paper done", "give me presentation ideas"])("not a thing to make: %s", (t) => expect(fileAsk(t)).toBeNull());
  it.each([["summarize this in a word doc", "doc"], ["read this and make a slideshow", "slides"], ["heres my prompt write me an essay", "doc"], ["use my notes to make a presentation", "slides"], ["here is the rubric, write the lab report", "doc"], ["look at the attached and create a study guide pdf", "doc"]])("handed over first: %s", (t, what) => expect(fileAsk(t)).toMatchObject({ what, from: true, bare: false }));
  it.each(["write a brief on the clean air act", "write 3 essays on rome", "make me a presentation due friday on whales", "write an article about scholarly debate"])("still made: %s", (t) => expect(fileAsk(t)).toMatchObject({ bare: false }));
  it("a very long line is never slow", () => { const t0 = Date.now(); fileAsk(`make me a ${"really nice ".repeat(400)}paper on x`); changesIt("make the ".repeat(300)); expect(Date.now() - t0).toBeLessThan(400); });
});
describe("changing it", () => {
  it.each(["make it shorter", "shorter", "add a slide about costs", "change the title to X", "make the intro stronger", "fix the grammar", "put it in apa", "remove slide 4", "rewrite the second paragraph", "make the slides purple", "sort by amount", "don't mention epic games", "add more examples", "add a paragraph on class schedules", "change my name to Sam", "make everything bigger", "make it sound like me", "remove the last two slides", "add 200 words", "can you make the font bigger", "add a source", "delete the third paragraph", "proofread it", "translate to spanish", "make sure every slide has a picture"])("%s", (t) => expect(changesIt(t)).toBe(true));
  it.each(["quiz me on it", "what's due", "turn it into a powerpoint", "thanks", "add it to my calendar", "make me a slideshow about dogs", "explain mitosis", "put it in my study room", "save it to my notes", "rename this chat", "change my schedule", "move my exam to the last week", "turn it off", "simplify the expression 2x+4x", "fix this sentence: me and him went to the store", "summarize https://x.org/a", "make a new tab", "update the settings", "write me a poem", "give me an example of osmosis", "delete it", "delete this paper", "add a friend", "keep going", "set a timer", "use the quadratic formula to solve it", "drop that class", "change the volume", "help me with the third problem"])("not: %s", (t) => expect(changesIt(t)).toBe(false));
  it("undo, another one, a question about it", () => {
    for (const t of ["undo that", "put it back", "undo", "go back to how it was"]) expect(undoesIt(t), t).toBe(true);
    for (const t of ["undo the citations in my google doc", "go back"]) expect(undoesIt(t), t).toBe(false);
    expect(anotherOne("make another one about dogs")).toBe("about dogs");
    for (const t of ["make another slide about dogs", "make another one"]) expect(anotherOne(t), t).toBeNull();
    for (const t of ["how many words is it", "is my thesis strong", "is it long enough", "does it flow", "what is the total"]) expect(asksIt(t), t).toBe(true);
    for (const t of ["what is a document", "is it going to rain", "who wrote this article", "what is the slope of the line", "how long is the drive to dallas"]) expect(asksIt(t), t).toBe(false);
    expect(asksIt("when is my paper due")).toBe(false);
  });
  it("a file they added: changed, or only asked about", () => {
    for (const t of ["fix the grammar in this", "make my paper better", "shorten it to 2 pages", "check it and fix the mistakes", "add a conclusion", "fix the typos", "rewrite this in my voice"]) expect(changesFile(t), t).toBe(true);
    for (const t of ["what is this about", "check my essay", "summarize it", "is my thesis good", "quiz me on this", "turn this into slides", "turn this into flashcards", "turn this into a quiz", "turn this in", "use this to answer question 3", "write a poem about this", "delete this file"]) expect(changesFile(t), t).toBe(false);
  });
});
describe("the answer to his question", () => {
  const w = { ask: fileAsk("make me a presentation")!, at: Date.now() };
  it("a topic", () => expect(answerTo(w, "photosynthesis, 8 slides")).toMatchObject({ ask: { what: "slides", bare: false, text: "make me a presentation: photosynthesis, 8 slides" } }));
  it("a topic that starts with why", () => expect(answerTo(w, "why rome fell")).toMatchObject({ ask: { bare: false } }));
  it("another kind of thing", () => expect(answerTo(w, "actually make it a paper")).toMatchObject({ ask: { what: "doc", bare: true } }));
  it("never mind", () => expect(answerTo(w, "never mind")).toEqual({ drop: true }));
  it("a question of its own ends it", () => { expect(answerTo(w, "how do i study better?")).toBeNull(); expect(answerTo(w, "what's due this week")).toBeNull(); });
  it.each(["what whales eat", "is social media bad for teens", "should college be free", "why do cats purr", "are electric cars better for the planet?", "search engines", "play therapy for kids"])("a topic: %s", (t) => expect(answerTo(w, t)).toMatchObject({ ask: { bare: false } }));
  it.each(["nvm", "no thanks", "nevermind", "forget it", "ok never mind"])("drops it: %s", (t) => expect(answerTo(w, t)).toEqual({ drop: true }));
  it.each(["ok", "yes", "idk", "thanks", "sure"])("not a topic, asked again: %s", (t) => expect(answerTo(w, t)).toHaveProperty("again"));
  it.each(["open d2l", "quiz me on chapter 3", "set a timer for 10 minutes", "2x + 4 = 10", "what time is it", "add my exam to the calendar", "remind me to call mom", "solve the third one", "what is due today"])("something else: %s", (t) => expect(answerTo(w, t)).toBeNull());
  it("it doesn't wait forever", () => expect(answerTo({ ...w, at: Date.now() - 11 * 60e3 }, "rome")).toBeNull());
});
describe("what students really type (review of Dec 29)", () => {
  const w = { ask: fileAsk("make me a presentation")!, at: Date.now() };
  it.each(["what are some good topics", "i dont have a topic yet", "help me pick", "give me some ideas", "wait", "hold on", "one sec"])("asked, not started: %s", (t) => expect(answerTo(w, t)).toHaveProperty("again"));
  it.each(["i changed my mind", "forget the presentation", "never mind i figured it out", "sorry wrong chat", "dont make it"])("drops it: %s", (t) => expect(answerTo(w, t)).toEqual({ drop: true }));
  it.each(["im tired", "fix my essay", "i need help with calc", "what does chapter 2 say", "whats mitosis", "make me flashcards on chapter 3", "i have a test tomorrow"])("something else: %s", (t) => expect(answerTo(w, t)).toBeNull());
  it.each(["how social media affects my generation", "why we sleep", "what i did over the summer", "why i want to go to med school", "can you make it about nike", "im writing about the cold war"])("a topic: %s", (t) => expect(answerTo(w, t)).toMatchObject({ ask: { what: "slides", bare: false } }));
  it("another kind, with a no in front", () => { expect(answerTo(w, "no i want a paper on dogs")).toMatchObject({ ask: { what: "doc", bare: false } }); expect(answerTo(w, "wait no make me a paper")).toMatchObject({ ask: { what: "doc", bare: true } }); });
  it.each(["i have to write a paper tonight but im so tired", "i need to write my paper but i dont know where to start", "i have to do an essay on hamlet what should i write about", "start my essay for english", "do my essay for my english class", "do my lab report for chem", "do my paper for dr smith", "do my worksheet for math", "i need articles on sharks", "looking for an article about sharks", "i need the article about dogs from class", "get me the slides from last class", "i need help understanding this article", "make me understand this article", "give my paper a grade", "give my essay a title", "get me a paper towel", "presentation on friday", "essay on my desk"])("not a thing to make: %s", (t) => expect(fileAsk(t)).toBeNull());
  it.each([["slides about mitosis", "slides"], ["essay on sleep 500 words", "doc"], ["powerpoint on the roman empire 10 slides", "slides"], ["write a program in java that sorts names", "code"], ["write 3 paragraphs about osmosis in a word doc", "doc"], ["i need a summary of the great gatsby in a word doc", "doc"], ["make a table in excel with my expenses", "sheet"], ["gimme a slideshow on this", "slides"], ["slides about this", "slides"], ["can i get this as a powerpoint", "slides"], ["i need this as a pdf", "doc"], ["we need a presentation on whales", "slides"]])("made: %s", (t, what) => expect(fileAsk(t)).toMatchObject({ what, bare: false }));
  const doc = { app: "doc", title: "Rome", near: true }, far = { ...doc, near: false }, slides = { app: "slides", title: "Rome", near: true };
  it.each(["give an example of a metaphor", "give two examples of irony", "simplify this 3x + 2x", "combine these 2x + 3x + 4", "translate this: donde esta la biblioteca", "sort the numbers 5 3 9 1", "finish the table for question 4", "turn this in", "turn in my paper", "cite this website", "move my essay to friday", "set it for 5pm", "fix my code: for i in range", "update my resume", "sort of", "undo", "undo please"])("leaves the document alone: %s", (t) => { expect(changesIt(t, doc)).toBe(false); expect(changesIt(t, slides)).toBe(false); });
  it.each(["rephrase that", "simpler", "put that in simpler words", "make it make sense", "make it shorter", "its too long"])("only when it was just talked about: %s", (t) => expect(changesIt(t, far)).toBe(false));
  it.each(["make it shorter", "its too long", "the intro is weak", "expand on the second point", "write a new intro", "add a picture of a dog", "no make it about cats instead", "make the intro stronger"])("changes it: %s", (t) => expect(changesIt(t, doc)).toBe(true));
  it("names a part of it, later on", () => { for (const t of ["make the intro stronger", "shorten my essay"]) expect(changesIt(t, far), t).toBe(true); expect(changesIt("slide 3 has a typo", slides)).toBe(true); expect(changesIt("change rent to 900", { app: "sheet", near: true })).toBe(true); expect(changesIt("shorten my essay", slides)).toBe(false); });
  it.each(["is my answer right", "what is the main point of the odyssey", "what's the average of 4 5 and 6", "how long is the paper supposed to be"])("no question about it: %s", (t) => expect(asksIt(t)).toBe(false));
  it.each(["undo please", "undo it please", "undo that last change", "undo the last edit"])("undo: %s", (t) => expect(undoesIt(t)).toBe(true));
  it("stop", () => { for (const t of ["stop", "cancel", "never mind", "forget it", "nvm", "dont make it", "stop writing the paper", "ok stop please", "cancel that"]) expect(stopsIt(t), t).toBe(true); for (const t of ["dont make it too long", "don't write it in first person", "stop the timer", "stop the music", "cancel my reminder", "quit chrome", "stop recording", "never mind the pictures", "stop using big words", "make it stop signs"]) expect(stopsIt(t), t).toBe(false); });
  it.each(["write a conclusion for this", "write a better intro", "tailor this resume to a marketing job", "add my new job to my resume", "can you make edits to my essay"])("a file they added, changed: %s", (t) => expect(changesFile(t)).toBe(true));
});
describe("a chat with files in it: who answers", () => {
  const c = { id: "c1", filesAt: 100, messages: [{ at: 200, made: { app: "doc" } }] }, older = { ...c, filesAt: 300 };
  it("the one who makes things, when it is about what he made since", () => {
    for (const t of ["undo", "make it shorter", "make another one about dogs", "how many words is it", "make slides from this"]) expect(forMaker(t, c, false), t).toBe(true);
    for (const t of ["what is chapter 2 about", "undo", "how many words is it"]) expect(forMaker(t, older, false), t).toBe(false);
  });
  it("stop is a stop while he works, and a word after", () => { expect(forMaker("stop", older, true)).toBe(true); expect(forMaker("stop", older, false)).toBe(false); });
});
