import { describe, expect, it } from "vitest";
import { namesProblem } from "../src/renderer/commands";
describe("does it name problems of a homework?", () => {
  it.each(["Do problem sixteen on my homework.", "do 16", "do sixteen and eighteen", "solve number 4", "do problem 16 but only part b", "answer the last question", "do the first two problems", "skip the second one and do the rest", "just do part b", "do 16b", "do only twenty-three", "do question number seven"])("yes: %s", (s) => expect(namesProblem(s)).toBe(true));
  it.each(["do this problem", "do the next one", "do the other one", "solve this", "do it for me", "do this one", "do my homework", "give me two examples", "do three more practice problems", "do ten minutes", "explain the part about taxes", "help me with my paper", "teach me how to do number 4", "explain problem 16", "show me how to do number 3", "help me understand the last question", "check my number 5", "how do I do problem 2", "make a study guide for problem 16"])("no: %s", (s) => expect(namesProblem(s)).toBe(false));
});
