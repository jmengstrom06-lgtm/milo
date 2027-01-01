// What Milo says with a new discussion draft: what is there, what is missing, what is left for the student.
import { describe, expect, it } from "vitest";
import { draftLine } from "../src/renderer/draftLine";

const say = (o: { body?: string; to?: string[]; spots?: number; want?: number; voice?: boolean; repliesOnly?: boolean }) =>
  draftLine({ topic: "Week 6", voice: !!o.voice, repliesOnly: o.repliesOnly, req: { replies: o.want ?? 0 }, draft: { body: o.body ?? "One two three.", replies: (o.to ?? []).map((to) => ({ to })), spots: o.spots ?? 0 } });

describe("draftLine", () => {
  it("nothing open, nothing missing: as ever", () => {
    expect(say({})).toBe("Here's your post for Week 6: 3 words. Change anything, then post it.");
    expect(say({ want: 2, to: ["Sarah Lee", "Al B"], voice: true })).toBe("Here's your post for Week 6: 3 words and 2 replies to classmates, in your own voice. Change anything, then post it.");
    expect(say({ repliesOnly: true, body: "", want: 1, to: ["Sarah Lee"] })).toBe("Here is your reply to Sarah for Week 6. Change anything, then post.");
    expect(say({ repliesOnly: true, body: "", want: 2, to: ["A", "B"] })).toBe("Here are 2 replies for Week 6. Change anything, then post.");
  });
  it("says the spots, and doesn't count their words", () => {
    expect(say({ body: "One two three. [YOUR EXAMPLE: a time you went along]", spots: 1 })).toBe("Here's your post for Week 6: 3 words. There is 1 spot in [brackets] only you can fill in. Do that first, then post it.");
    expect(say({ spots: 3 })).toMatch(/are 3 spots/);
  });
  it("says which replies are missing", () => {
    expect(say({ want: 2 })).toMatch(/3 words\. It needs 2 replies, and I don't have any yet\./);
    expect(say({ want: 2, to: ["A"] })).toMatch(/1 reply to a classmate\. It needs 2 replies, and I only have 1\./);
    expect(say({ want: 1 })).toMatch(/It needs 1 reply, and I don't have it yet\./);
    expect(say({ want: 2, to: ["A"], repliesOnly: true, spots: 2 })).toMatch(/I only have 1\. There are 2 spots/);
  });
});
