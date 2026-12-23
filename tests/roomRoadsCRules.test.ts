// Part C, rules C1 to C5 (the roads around the gate), each on the real App.tsx on the mic Milo reopened himself.
import { afterEach, describe, expect, it, vi } from "vitest";
import { anyRoad, bbNames, bubbles, flush, hear, said, sayLine, type World } from "./roomRoadsC.harness";
import { CARD_CHANGE_HOW, card, NEW_HINT, opened, ran, research, room, RQ, snap, wentNowhere, world } from "./roomRoadsC.shared";

afterEach(() => void vi.useRealTimers());
/** The line only, no card countdown. */
const only = async (w: World, text: string) => {
  sayLine(w.e);
  await flush();
  await hear(w, 0, text);
};
const sets = (w: World) => w.calls("setPendingCmd").map((a) => ({ text: String(a[0]), goNow: a[1], sure: a[2] }));
/** The finished line shows on the card and waits its countdown: joined once, never "at once", not sure. */
const joinedOnCard = (w: World, start: string, rest: string) => {
  expect(sets(w).length, `joined once: ${JSON.stringify(opened(w))}`).toBe(1);
  expect(sets(w)[0].text.startsWith(start), sets(w)[0].text).toBe(true);
  expect(sets(w)[0].text).toContain(rest);
  expect(sets(w)[0].goNow, "never at once: the student sees it first").toBe(false);
  expect(sets(w)[0].sure).toBe(false);
  expect(w.calls("runPending")).toEqual([]);
  expect(w.calls("route")).toEqual([]);
};

describe("C1: an unfinished sentence, the join road", () => {
  const start = (tail: string, ageMs: number) => (w: World) => {
    w.env.lastCommand.current = `open my chemistry${tail}`;
    w.env.lastCommandAt.current = Date.now() - ageMs;
    w.env.lastCommandSure.current = true;
  };
  it.each([" and", " so", ", um", ","])("'open my chemistry%s' + 'lab notes' within 6 s: on the card, waiting", async (tail) => {
    const w = await world(start(tail, 1000));
    await only(w, "lab notes");
    joinedOnCard(w, "open my chemistry", "lab notes");
  });
  it.each(["lab notes go", "lab notes do it", "lab notes thanks"])("'%s' finishes the sentence but still waits the countdown", async (line) => {
    const w = await world(start(" and", 1000));
    await only(w, line);
    joinedOnCard(w, "open my chemistry", "lab notes");
  });
  it("after 6 s it is not joined", async () => {
    const w = await world(start(" and", 6500));
    const before = snap(w);
    await room(w, "lab notes");
    wentNowhere(w, "lab notes", before);
  });
});

describe("C1: an unfinished sentence, the card road", () => {
  it.each(["my notes", "my notes go", "my notes do it"])("card 'open the', 1 s old, '%s': joined on the card, waiting", async (line) => {
    const w = await world(card("open the", 1000, true));
    await only(w, line);
    joinedOnCard(w, "open the", "my notes");
  });
  it.each([6500, 7500])("card 'open the', %i ms old: not joined", async (ms) => {
    const w = await world(card("open the", ms, true));
    const before = snap(w);
    await only(w, "my notes");
    wentNowhere(w, "my notes", before);
  });
});

describe("C2: a finished command is never touched", () => {
  const LINES = ["and my mail", "so what about english", "then email it to sarah", "also the other one", "my mail", "that's the blue folder"];
  it.each(LINES)("'%s' 2 s after 'open my notes': keeps running, one quiet hint, the words go nowhere", async (line) => {
    const w = await world(ran("open my notes", 2000));
    const before = snap(w);
    await room(w, line);
    wentNowhere(w, line, before);
    expect(w.calls("stopTask"), "the running task is not stopped").toEqual([]);
    expect(w.calls("hush"), "he is not hushed").toEqual([]);
    expect(w.env.runId.current, "what was starting is not cancelled").toBe(0);
    expect(w.env.lastRun.current?.text).toBe("open my notes");
    expect(bbNames(w)).not.toContain("merged_into_last_command");
    expect(bubbles(w).filter((b) => b === NEW_HINT || b === CARD_CHANGE_HOW).length, `one quiet hint: ${JSON.stringify(bubbles(w))}`).toBe(1);
  });
  const half = (ageMs: number) => (w: World) => {
    ran("open my chemistry and", ageMs)(w);
    w.env.lastCommand.current = ""; // (only the merge road can take it)
  };
  it.each(["the lab notes", "and the lab notes", "the lab notes go"])("an unfinished one 1 s ago: '%s' merges, on the card, waiting", async (line) => {
    const w = await world(half(1000));
    await only(w, line);
    joinedOnCard(w, "open my chemistry and", "lab notes");
  });
  it("an unfinished one 7 s ago: not merged, not stopped", async () => {
    const w = await world(half(7000));
    const before = snap(w);
    await room(w, "and the lab notes");
    wentNowhere(w, "and the lab notes", before);
    expect(w.env.runId.current).toBe(0);
  });
});

describe("C3: the research add", () => {
  it.each(["and also the 1930s", "and include the losing side", "about the electoral college", "especially the popular vote"])("finished question 2 s ago: '%s' is not added", async (line) => {
    const w = await world(research(RQ, 2000));
    const before = snap(w);
    await room(w, line);
    wentNowhere(w, line, before);
    expect(w.env.researchStart.current.q).toBe(RQ);
  });
  it.each(["and", "and,", ","])("unfinished question ('%s') 1 s ago: the rest is added, on the card", async (tail) => {
    const q = tail === "," ? `${RQ},` : `${RQ} ${tail}`;
    const w = await world(research(q, 1000));
    await only(w, "and also the 1930s");
    // (round 2, E1: on a card that waits for the student's OK, never a search by itself)
    expect(w.calls("research"), JSON.stringify(opened(w))).toEqual([]);
    joinedOnCard(w, RQ, "1930s");
  });
  it.each([6500, 7500])("unfinished question %i ms ago: not added", async (ms) => {
    const w = await world(research(`${RQ} and`, ms));
    const before = snap(w);
    await room(w, "and also the 1930s");
    wentNowhere(w, "and also the 1930s", before);
  });
});

describe("C4: a bare go repeats nothing", () => {
  const GOS = ["go", "go ahead", "do it", "send it", "ok go", "yeah do it", "start"];
  it.each(GOS)("'%s' 2 s after a finished command: nothing is repeated", async (line) => {
    const w = await world(ran("open my notes", 2000));
    await room(w, line);
    expect(opened(w), "nothing runs").toEqual([]);
    expect(w.pendingRef.current).toBeNull();
    expect(bubbles(w).some((b) => /didn't catch/i.test(b))).toBe(false);
  });
  it.each(GOS)("'%s' 30 s after it: nothing is repeated", async (line) => {
    const w = await world((x) => (ran("email sarah the lab notes", 30_000)(x), void (x.env.lastRun.current = null)));
    await room(w, line);
    expect(opened(w)).toEqual([]);
  });
  it.each(["go", "go ahead", "do it", "send it"])("'%s' with the student's card up: runs that card, as today", async (line) => {
    const w = await world(card("open my notes", 1000, false));
    await only(w, line);
    expect(w.calls("card_run")).toEqual([["open my notes", true]]);
  });
});

describe("C5: the name on the reopened mic", () => {
  it.each(["milo open study", "Milo, open study", "MILO open study", "open study, Milo.", "open study milo", "hey milo open study", "ok milo open study", "okay, Milo, open study", "so anyway hey milo open study"])(
    "'%s' has the name: it goes on, never as sure",
    async (line) => {
      const w = await world();
      await room(w, line);
      expect(anyRoad(w).length, `taken: ${JSON.stringify(bubbles(w))}`).toBeGreaterThan(0);
      expect(sets(w).filter((s) => s.sure !== false)).toEqual([]);
      expect(w.calls("runPending").filter((a) => a[1] !== false)).toEqual([]);
      expect(bbNames(w)).not.toContain("reopened_needs_name");
    },
  );
  it.each(["mila open study", "Mila, open study", "my low open study", "mylo, open study", "miilo open study", "open study mila", "hey mila open study", "i told mila to open study", "it was my low, open study", "i think milo should open study", "did milo open study yesterday"])(
    "'%s' does not have the name: it goes nowhere",
    async (line) => {
      const w = await world();
      const before = snap(w);
      await room(w, line);
      wentNowhere(w, line, before);
      expect(said(w)).toEqual([]);
    },
  );
});
