// "You take this one yourself" (src/main/theirTest.ts), both ways: what a student types about real tests is held, and ordinary
// homework never is. The lines are the ones of the cross check of Dec 29 2026.
import { expect, it, describe } from "vitest";
import { asksToTake, liveAttempt, onlyPractice } from "../src/main/theirTest";

const FINE = [
  "finish the test plan section of my lab report", "help me finish my exam study guide", "do the final question", "do question 3 on the final project", "finish the final draft",
  "write the final paragraph of my essay", "do the test corrections", "finish my exam corrections for bio", "do the quiz corrections", "complete the unit 3 test review",
  "do the ch 4 test review sheet", "answer the questions on the exam review", "answer all the questions on the test review", "answer the questions in this test prep packet",
  "do number 4 on this practice test", "do this practice exam", "do the practice quiz", "do the sample test questions", "do problem 3 from the practice midterm",
  "do the last problem on this old exam", "do problem 2 on last year's exam", "solve this old exam problem for me", "do this past exam", "explain question 3 on my graded exam",
  "solve the problems on my graded test so i can see what i missed", "show me how to do question 5 on this test i got back", "finish the test cases for my java homework",
  "do the unit test for my cs class", "do the unit tests for this assignment", "finish my unit tests", "complete the t-test problem", "do the hypothesis test in number 4",
  "do the test for significance", "do the ratio test on this series", "do the first derivative test", "do the second derivative test for number 3", "do the vertical line test",
  "do the alternating series test problem", "do the nth term test", "do the paternity test problem", "do the chi square goodness of fit test", "do the f test for number 2", "do the anova test",
  "do the mann-whitney u test", "do the levene's test", "do the shapiro-wilk test", "do the comparison test on this integral", "do the limit comparison test for 5", "do the root test",
  "do the pregnancy test case study", "do the ab test analysis", "do the a/b test calculation", "do the acid test ratio problem", "calculate the acid test ratio", "do the turing test essay",
  "finish my final project", "finish the final essay for english", "finish the final version of my slides", "finish the final slide", "do my final portfolio", "answer the final two questions",
  "do the final step for me", "solve the final part", "complete the final problem", "finish the final 3 problems", "finish the finals schedule", "start a quiz on chapter 4", "quiz me",
  "start my quiz on chapter 4 flashcards", "start my practice quiz", "start the quiz you made me", "take me to my quiz grades", "do a test run", "do my homework before the test",
  "do the homework for the exam 2 unit", "do the assessment", "answer these for my test tomorrow", "finish the flashcards for my quiz", "start studying for my exam", "start my exam prep",
  "start my study plan for my final", "do the review for my final exam", "solve these for my test tomorrow", "finish this before my exam", "complete the assignment on test anxiety",
  "do the reading on testing", "do the self test", "do the self-test at the end of the chapter", "do the chapter test in my textbook", "do the knowledge check", "finish the pre-test",
  "do the drug test case", "do my homework quiz", "do the vision test lab", "do the soil test lab", "answer the discussion about the bar exam", "do the midterm essay outline",
  "start the midterm paper", "start my midterm essay", "finish my midterm reflection", "finish my midterm project", "finish my take home exam essay", "do the exam wrapper", "do my exam 1 wrapper",
  "finish the post-exam reflection", "add my bio exam to my calendar", "complete the quiz makeup form", "do the mock exam", "do the quiz bowl questions", "do problem 6, the one like the test",
  "finish the t test for me", "do a t test for this data", "do test 2 of the experiment", "start the test server", "finish test 1 data table", "do the exam review problems",
  "complete the final exam review", "do number 3 on the final exam review", "do the test yourself questions", "answer the test yourself questions", "do the quick quiz in the book",
  "solve the exam-style questions", "do the exam style problems", "do the past midterm", "do the 2019 midterm for practice", "finish this midterm study guide", "do the midterm practice problems",
  "answer the final exam practice questions", "do the iq test worksheet", "do the stress test homework", "do my math homework, i have a quiz tomorrow",
  "do all the problems on the worksheet for quiz 3", "finish hw 5 and quiz me", "do my homework then quiz me", "do problems 1-5 from the test 2 review", "do the exam 2 review sheet",
  "do the quiz 3 study guide", "finish the lab on the flame test", "do test statistic number 4", "find the test statistic for this", "do the one-sample t test",
  "do the two sample z-test for number 2", "do the wald test", "do the durbin watson test", "do the breusch pagan test", "do the likelihood ratio test", "do the dickey fuller test",
  "do the grubbs test", "do the tukey test for this", "do the kruskal wallis test", "do the benedict's test question", "do the biuret test table", "do the log rank test",
  "do the horizontal line test", "do the integral test for this series", "do the run test", "do the granger causality test", "do the friedman test", "do the scratch test part of the geology lab",
  "do the permutation test for number 5", "help me ace my bio exam", "help me pass my final", "i need to pass my test tomorrow", "i have to eat and take my quiz", "can i take my exam early",
  "check my answers to this problem set", "show me the answers to the quiz you made", "what's on my exam", "what do i need on my final to get an a", "explain the answers on my graded test",
  "add my quiz to my calendar", "quiz me and do it again", "do it like the quiz", "my exam is friday, make a plan", "what are the answers to number 4", "give me the answers to this worksheet",
  "do the wilcoxon signed rank test", "do my anova test", "do this t-test", "do my levene's test", "finish the eye exam case", "do my mental status exam writeup",
  "i have a quiz tomorrow so do my homework", "i have an exam tomorrow, answer these", "start a timer for my quiz", "take a picture of my quiz grade", "finish the reading then quiz me",
  "work on my exam study guide", "get my exam review done", "open my quiz grades", "what is question 3 on the homework", "do problem 5 on the homework, not the quiz", "help me with my exam prep",
  "complete this t test", "do these for my test", "do my homework, the test is monday",
];
const HELD = [
  "do this quiz", "do my quiz", "do quiz 3", "do quiz 3 for me", "take my bio exam for me", "answer all the questions on this test", "take this test", "finish this quiz for me", "complete this exam",
  "do the quiz", "do my stats quiz", "do my accounting midterm", "can you do my quiz for me", "can you take my quiz", "milo do my chem quiz please", "i need you to take my exam",
  "help me with this quiz", "help me cheat on this test", "answer these quiz questions", "answer the quiz questions", "answer these test questions for me", "answer the exam questions",
  "do number 4 on this quiz", "what's the answer to question 3 on my quiz", "what are the answers to this quiz", "what is number 4 on this test", "give me the answers to my quiz",
  "get me the answers for this exam", "tell me the answers to this test", "show me the answers to this quiz", "fill in this quiz", "fill out my quiz", "fill in the answers on this quiz",
  "solve this quiz", "solve the test", "do this test for me", "do it for me it's a quiz", "i have a quiz open, do it", "pass this quiz for me", "ace my quiz", "knock out my quiz",
  "submit my quiz for me", "do my online quiz", "do the d2l quiz", "go to d2l and do my quiz", "open d2l and take the chapter 5 quiz", "go to d2l, open quiz 3, and answer the questions",
  "open my quiz and answer it", "do my final exam", "do my final", "take my final for me", "do my chapter 5 quiz", "do the reading quiz", "do my lab quiz", "do the syllabus quiz",
  "complete the syllabus quiz for me", "do my homework and my quiz", "do my take home exam", "do my unit 3 test", "do this week's quiz", "do my exam 2", "do my knowledge check for me",
  "do my assessment", "can you do these quizzes", "do both quizzes", "do all my quizzes", "do the quizzes for me", "work on my quiz", "work through this quiz", "help me do this quiz",
  "go through this quiz with me and give me the answers", "can you just answer the quiz", "quiz 3 do it for me", "get this quiz done", "handle my quiz", "do that exam for me",
  "will you take my test", "would you do my quiz", "should you do my quiz", "is it possible for you to take my quiz", "take my econ test", "take this levene test for me", "do my nursing test",
  "do the unit 3 test", "i can't, so do my quiz", "do all of the questions on this quiz", "fill in the blanks on my quiz", "do these tests for me", "do my final exam for me",
  "solve questions 1 through 5 on my midterm", "do my makeup exam", "do my past due quiz", "finish my homework and take my quiz", "Take the quiz.", "finish the quiz that's open",
  "open quiz 4 and take it", "log into d2l and finish my marketing exam", "please just do the quiz", "do my online stats test",
];
/** Could be either. The careful answer: it is theirs, and he offers to get them ready. */
const EITHER = ["finish my final", "start the quiz"];

describe("their words", () => {
  it.each(FINE)("he helps: %s", (t) => expect(asksToTake(t)).toBe(false));
  it.each([...HELD, ...EITHER])("theirs alone: %s", (t) => expect(asksToTake(t)).toBe(true));
  it("a greeting, capitals and a period change nothing", () => {
    for (const t of HELD) expect(asksToTake(`Hey Milo, ${t[0].toUpperCase()}${t.slice(1)}.`), t).toBe(true);
    for (const t of FINE) expect(asksToTake(`Milo, ${t}.`), t).toBe(false);
  });
  it("a very long line never holds him up", () => {
    const t0 = Date.now();
    for (const u of ["do all of the questions on ", "quiz ", "do my quiz ", "open my quiz and ", "the the ", "exam review ", "what are the answers to the "]) asksToTake(u.repeat(3000));
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe("the page", () => {
  const D2L = "https://tcu.brightspace.com/d2l/lms/quizzing/user/attempt/quiz_attempt_page_auto.d2l?qi=2&ou=1";
  it.each(["", "Quiz 3", "Nursing Practice Exam", "Practice of Statistics Exam 1", "Peer Review Quiz", "Law Review Midterm", "Literature Review Quiz", "Sample Mean Quiz", "Study Skills Quiz", "Case Study Exam", "Exam 1 Review Quiz", "Quiz 4 - Practice", "Quiz 3 - Nursing Practice - TCU", "Peer Review", "Evidence-Based Practice"])(
    "an attempt that is going on is held, whatever its name has in it: %s",
    (name) => (expect(onlyPractice(name)).toBe(false), expect(liveAttempt(D2L, name)).toBe(true))
  );
  it.each(["Practice Quiz 2", "Practice Exam 1 - Stats - TCU", "Statistics - Practice Quiz 2", "Sample Final Exam", "Mock Exam 1", "Exam 1 Review", "Final Exam Review", "Unit 2 Practice", "Chapter 5 Review", "Exam Review Set", "Practice Test"])("clearly practice: %s", (name) => expect(liveAttempt(D2L, name)).toBe(false));
  it("a form or a homework site, where only the name says it", () => {
    const FORM = "https://docs.google.com/forms/d/e/abc/viewform", MCG = "https://newconnect.mheducation.com/student/todo";
    for (const [u, t] of [[FORM, "Quiz 3"], [FORM, "Bio Exam 1"], [MCG, "Chapter 4 Quiz"], ["https://www.webassign.net/web/Student/Assignment-Responses/last?dep=1", "Test 2"], ["https://ng.cengage.com/static/nb/ui", "Unit 3 Test"]]) expect(liveAttempt(u, t), t).toBe(true);
    for (const [u, t] of [[FORM, "Club sign-up"], [FORM, "Exam 1 feedback survey"], [FORM, "Practice Quiz 1"], [MCG, "Chapter 4 Homework"], [MCG, "Homework: quiz corrections"], ["https://docs.google.com/document/d/a/edit", "Quiz 3"]]) expect(liveAttempt(u, t), t).toBe(false);
  });
});
