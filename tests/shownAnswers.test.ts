// "Answered" means answered, also when he only shows the answers; and what the student typed on the discussion card goes
// along with a spoken change. Fakes only.
import fs from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("react", async () => await import("./fixtures/miniReact"));
import { createElement } from "react";
import { firstOnly } from "../src/main/homeworkRun";
import { COULD_NOT } from "../src/main/noAnswer";
import { readThrough, type RTItem } from "../src/main/readThrough";
import { sweepCore, sweepSummary, type SweepItemCore } from "../src/main/sweepCore";
import { mount } from "./fixtures/miniReact";

const q = (label: string, answer: string, kind: SweepItemCore["kind"] = "none", work = ""): RTItem => ({ label, answer, kind, work, place: Number(label), box: { x: 0, y: Number(label) * 100, width: 300, height: 50 } });
const SHEET = [q("1", "7"), q("2", "x"), q("3", "x", "none", "divide both sides by 2"), q("4", "N/A", "choose"), q("5", "None given", "select"), q("6", "?", "type")];
const show = (items: RTItem[], o: { fill?: boolean; short?: string } = {}) =>
  sweepCore<RTItem>({ plan: async () => ({ ok: true, items: items.map((i) => ({ ...i })), more: false, ...(o.short ? { short: o.short } : {}) }), fill: async () => false, scroll: async () => false, top: async () => {}, stopped: () => false }, { fill: !!o.fill });
const ANSWERS = ["7", COULD_NOT, "x", "N/A", "None given", COULD_NOT];

it("fill off: a stand-in is not worked out, and not counted; choices and a real x stay", async () => {
  const o = await show(SHEET);
  expect(o.results.map((r) => r.answer)).toEqual(ANSWERS);
  expect(o.missed).toEqual(["2", "6"]);
  expect(sweepSummary(o, false)).toBe("Done. 4 answers on screen for you to type in. I couldn't work out numbers 2 and 6.");
});
it("a page that can't be typed into", async () => {
  const o = await show([q("1", "7"), q("2", "n/a"), q("3", "B")], { fill: true });
  expect([o.readOnly, o.missed]).toEqual([true, ["2"]]);
  expect(sweepSummary(o, false)).toBe("This page can't be typed into, so the 2 answers I have are on the card. I couldn't work out number 2.");
});
it("nothing worked out: no answers, and never \"Done\"", async () => {
  expect(sweepSummary(await show([q("1", "x"), q("2", "?")]), false)).toBe("I couldn't work out numbers 1 and 2.");
});
it("no room to go on: still said", async () => {
  const o = await show([q("1", "7"), q("2", "x")], { short: "That's it for this month." });
  expect(o.missed).toEqual(["2"]);
  expect(sweepSummary(o, false)).toBe("1 answer on screen for you to type in. I couldn't work out number 2. That's it for this month.");
});
it("the fast loop: the same, and a later screen that has the answer gives it", async () => {
  const reads = [[q("2", "12"), q("3", "TBD")]];
  let looks = 0;
  const o = await readThrough<RTItem>(
    {
      step: async (to) => (to === "down" && looks < reads.length ? { ok: true, look: ++looks, ended: false, travelled: 300, nothingNew: false } : { ok: true, look: 9, ended: true, travelled: 0, nothingNew: true }),
      read: async (look) => ({ ok: true, items: reads[look - 1], more: false }),
      drop: () => {}, show: () => {}, stopped: () => false,
    },
    { look: 0, read: { ok: true, items: [q("1", "7"), q("2", "x")], more: true } },
    { fromTop: true },
  );
  expect(o.results.map((r) => r.answer)).toEqual(["7", "12", COULD_NOT]);
  expect(o.missed).toEqual(["3"]);
});
it("only the first screen: the same", () => {
  const few = firstOnly([q("1", "7"), q("2", COULD_NOT)], null, { text: "", rest: "No room." })!;
  expect(few.out.missed).toEqual(["2"]);
  expect(sweepSummary(few.out, false)).toMatch(/^1 answer on the card .*couldn't work out number 2\. No room\.$/);
});
it("the card counts only answers", async () => {
  const { SweepSummary } = await import("../src/renderer/Sweep");
  const o = await show(SHEET);
  const card = mount(createElement(SweepSummary, { s: { items: [], index: -1, status: "done", results: o.results, fill: false } as never, style: {}, onClose: () => {}, hover: () => {} }));
  expect(card.text()).toContain("4 answers, ready to copy");
  expect(card.text()).toContain(COULD_NOT);
});

it("what the student types on the discussion card is kept for a spoken change", async () => {
  const { DiscussionCard } = await import("../src/renderer/WritingCards");
  const draft = { subject: "s", body: "Groups matter. [YOUR EXAMPLE: a time you went along]", replies: [{ parentId: 1, to: "Sarah", excerpt: "", body: "Hi." }], checklist: [], spots: 1 };
  const edits: MiloDraft[] = [];
  const card = mount(createElement(DiscussionCard, { r: { ok: true, course: "Psych", topic: "Week 6", prompt: "", due: null, req: { minWords: 0, replies: 1 }, already: false, url: "", voice: false, draft }, style: {}, hover: () => {}, busy: false, onEdit: (d) => edits.push(d), onChange: () => {}, onPost: () => {}, onClose: () => {} }));
  const type = async (label: string, value: string) => (card.nodes().find((n) => n.props["aria-label"] === label)!.props.onChange({ target: { value } }), await new Promise((r) => setTimeout(r)));
  await type("Post", "Groups matter. My team all shaved their heads.");
  await type("Reply to Sarah", "Good point.");
  expect(edits.at(-1)).toMatchObject({ body: "Groups matter. My team all shaved their heads.", replies: [{ body: "Good point." }] });
  // (App.tsx can't be mounted here: its wiring, as written)
  const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
  expect(app).toContain("onEdit={(d) => void (onDraftCard.current = d)}");
  expect(app).toMatch(/followsUpDraft\(text\)\) \{\s*change = text;\s*previous = onDraftCard\.current \?\? discussion\.draft;/);
  expect(app).toMatch(/onDraftCard\.current = r\.draft;\s*setDiscussion\(\{ \.\.\.r \}\);/);
});
