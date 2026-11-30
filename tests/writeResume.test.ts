import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanSpec } from "../src/main/assignmentSpec";
import { partsLeft, Stopped, writeToSpec, type WriteState } from "../src/main/assignmentWriter";
import { clearPaper, loadPaper, pendingOf, saveDir, savePaper } from "../src/main/writeSave";
import { isFinishPaper } from "../src/renderer/commands";

const spec = cleanSpec({
  title: "Policy Brief",
  style: "APA",
  total_words: 300,
  parts: [
    { heading: "Background", goal: "Why food waste matters", words: 100, sources: 1 },
    { heading: "Options", goal: "Ways to cut it", words: 100, sources: 1 },
    { heading: "Recommendation", goal: "What to do", words: 100, sources: 0 },
  ],
  source_rule: { min_total: 2, scholarly: true },
});
const src = (last: string, year: number) => ({ kind: "article" as const, title: `${last} study`, authors: [`A. ${last}`], year, container: "Journal", url: `https://doi.org/10/${last}`, notes: "abstract" });
const words = (n: number, cite = "") => `${cite} ${Array.from({ length: n }, (_, i) => `word${i}`).join(" ")}.`.trim();
const plan = { title: "Cutting Food Waste", parts: spec.parts.map((p) => ({ ...p, searches: [] as string[] })) };
const full: WriteState = {
  plan,
  srcs: [[src("Smith", 2020)], [src("Lee", 2019)], []],
  researched: [true, true, true],
  texts: [words(100, "Waste is high (Smith, 2020)."), words(100, "Composting helps (Lee, 2019)."), words(100)],
};
const ctx = (a: Partial<Parameters<typeof writeToSpec>[3]> = {}) => ({ onProgress: () => {}, selfCheck: false, ...a });

describe("a paper in progress survives a stop, a quit, a crash or Google signing out", () => {
  it("everything already written: no rewriting, just the doc", async () => {
    const makeDoc = vi.fn(async () => ({ url: "doc://x" }));
    const r = await writeToSpec("brief", spec, {}, ctx({ resume: full, makeDoc }));
    expect(makeDoc).toHaveBeenCalledOnce();
    expect(r.texts).toEqual(full.texts);
    expect(r.sources).toBe(2);
  });
  it("Google signs out at the very end: the finished parts are already saved", async () => {
    const saved: WriteState[] = [];
    const makeDoc = async () => {
      throw new Error("Google not connected");
    };
    await expect(writeToSpec("brief", spec, {}, ctx({ resume: full, makeDoc, save: (s) => saved.push(JSON.parse(JSON.stringify(s))) }))).rejects.toThrow();
    expect(partsLeft(saved[saved.length - 1])).toEqual([]);
  });
  it("stopped: what was written stays, and the stop is a Stopped (so Milo offers to finish)", async () => {
    const half: WriteState = { ...full, texts: [full.texts[0], "", ""], researched: [true, true, true] };
    const saved: WriteState[] = [];
    await expect(writeToSpec("brief", spec, {}, ctx({ resume: half, aborted: () => true, save: (s) => saved.push(JSON.parse(JSON.stringify(s))) }))).rejects.toBeInstanceOf(Stopped);
    expect(saved[saved.length - 1].texts[0]).toBe(full.texts[0]);
    expect(partsLeft(saved[saved.length - 1])).toEqual([1, 2]);
  });
  it("a saved plan for a different spec is ignored, never mixed in", () => {
    expect(partsLeft({ plan: { title: "x", parts: [] }, texts: [] })).toEqual([]);
  });
});

describe("the saved file", () => {
  let dir = "";
  beforeEach(() => saveDir((dir = fs.mkdtempSync(path.join(os.tmpdir(), "milo-save-")))));
  const a = { kind: "assignment" as const, course: { id: 1, name: "Organizational Behavior", short: "OB", code: "", subject: "" }, name: "Journal", due: null, url: "", text: "Write it." };
  it("saves, loads, says how far it got, and clears", () => {
    savePaper({ key: "1|Journal", a, spec, answers: {}, state: { ...full, texts: [full.texts[0], "", ""] } });
    expect(pendingOf(loadPaper())).toEqual({ name: "Journal", course: "OB", done: 1, of: 3 });
    clearPaper();
    expect(loadPaper()).toBeNull();
  });
  it("old saves (over 2 weeks) aren't offered", () => {
    savePaper({ key: "k", a, spec, answers: {}, state: null });
    expect(loadPaper(Date.now() + 15 * 864e5)).toBeNull();
  });
  it("a broken file is ignored, not a crash", () => {
    fs.writeFileSync(path.join(dir, "writing-in-progress.json"), '{"v":1,"at":');
    expect(loadPaper()).toBeNull();
    expect(pendingOf(loadPaper())).toBeNull();
  });
});

describe("asking to finish", () => {
  it.each(["finish my paper", "Milo, finish my paper", "keep writing my essay", "resume the assignment", "can you finish my journal", "continue writing my paper"])("%s", (t) => expect(isFinishPaper(t)).toBe(true));
  it.each(["finish my homework tonight with me", "write my paper", "my paper is finished"])("not: %s", (t) => expect(isFinishPaper(t)).toBe(false));
});

import { readReview } from "../src/main/assignmentWriter";
describe("the self-check reviewer's answer", () => {
  it("reads lists that arrive as JSON text, and drops parts that don't exist", () => {
    expect(readReview('[{"n":1,"ok":false,"problems":"[\\"Missing the obstacle\\"]"},{"n":9,"ok":false,"problems":["x"]}]', 3)).toEqual([{ n: 1, ok: false, problems: ["Missing the obstacle"] }]);
  });
  it("a part with no problems counts as ok", () => expect(readReview([{ n: 2, ok: false, problems: [] }], 3)).toEqual([{ n: 2, ok: true, problems: [] }]));
  it("garbage is no review, not a crash", () => expect(readReview("nope", 3)).toBeNull());
});

describe("watch it write", () => {
  const fakeLive = (o: { startFails?: boolean; finishFails?: boolean } = {}) => {
    const calls = { start: 0, shows: [] as number[], finish: 0, skeleton: [] as string[] };
    return {
      calls,
      live: {
        start: async (_t: string, sk: { text: string }[]) => {
          calls.start++;
          calls.skeleton = sk.map((p) => p.text);
          if (o.startFails) throw new Error("google down");
          return { url: "doc://live" };
        },
        show: (i: number) => void calls.shows.push(i),
        finish: async () => {
          calls.finish++;
          if (o.finishFails) throw new Error("google down");
          return { url: "doc://live" };
        },
      },
    };
  };
  it("the doc opens first with every heading, parts appear, and the finished paper lands in the same doc", async () => {
    const f = fakeLive();
    const makeDoc = vi.fn(async () => ({ url: "doc://new" }));
    const seen: { live?: string; say?: string }[] = [];
    const r = await writeToSpec("brief", spec, {}, ctx({ resume: full, makeDoc, live: f.live, onProgress: (p) => seen.push(p) }));
    expect(f.calls.start).toBe(1);
    expect(f.calls.skeleton).toEqual(expect.arrayContaining(["Cutting Food Waste", "Background", "Options", "Recommendation"]));
    expect(f.calls.shows.sort()).toEqual([0, 1, 2]);
    expect(makeDoc).not.toHaveBeenCalled();
    expect(r.url).toBe("doc://live");
    expect(seen.find((p) => p.live)?.live).toBe("doc://live");
    expect(seen.filter((p) => p.say).map((p) => p.say)).toContain("Formatting it and adding your references.");
  });
  it("Google hiccups at the start: no live doc, the paper still gets written the usual way", async () => {
    const f = fakeLive({ startFails: true });
    const makeDoc = vi.fn(async () => ({ url: "doc://new" }));
    const seen: { say?: string }[] = [];
    const r = await writeToSpec("brief", spec, {}, ctx({ resume: full, makeDoc, live: f.live, onProgress: (p) => seen.push(p) }));
    expect(r.url).toBe("doc://new");
    expect(f.calls.shows).toEqual([]);
    expect(seen.some((p) => p.say)).toBe(false); // never "your doc is open" when it isn't
  });
  it("the final rewrite fails: a fresh doc in one go, nothing lost", async () => {
    const f = fakeLive({ finishFails: true });
    const makeDoc = vi.fn(async () => ({ url: "doc://new" }));
    const r = await writeToSpec("brief", spec, {}, ctx({ resume: full, makeDoc, live: f.live }));
    expect(makeDoc).toHaveBeenCalledOnce();
    expect(r.url).toBe("doc://new");
  });
});
