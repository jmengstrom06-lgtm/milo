// Honest ending (window spec, W4): the first reading said there is more and no scroll moved the page: never a plain
// "Done". And W6: the request tells the AI to say what is missing. Fakes as in tests/readThrough.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => import("./stubs/electron"));
vi.mock("../src/main/account", async (orig) => ({ ...(await orig<typeof import("../src/main/account")>()), backend: async () => null }));

import { readThrough, type RTDeps, type RTItem, type RTStep } from "../src/main/readThrough";
import { sweepCore, sweepSummary, type SweepOutcome } from "../src/main/sweepCore";
import { sweepPlan } from "../src/main/brain";

const item = (n: number): RTItem => ({ label: String(n), answer: `A${n}`, kind: "none", printed: true, place: n, fuller: false, box: { x: 40, y: 80 * n, width: 400, height: 60 } });
/** a page with `screens` more screens below the first, one question on each */
function deps(screens: number): RTDeps<RTItem> {
  let at = 0, look = 0;
  const atLook = new Map<number, number>();
  return {
    step: async (to): Promise<RTStep> => {
      const next = to === "down" ? Math.min(screens, at + 1) : to === "up" ? Math.max(0, at - 1) : to === "back" ? 0 : at;
      const travelled = (next - at) * 330, ended = (to === "up" || to === "down") && next === at;
      at = next;
      atLook.set(++look, at);
      return { ok: true, look, ended, travelled, nothingNew: to === "back" };
    },
    read: async (l) => ({ ok: true, items: [item(atLook.get(l)! + 1)], more: atLook.get(l)! < screens }),
    drop: () => {},
    show: () => {},
    stopped: () => false,
  };
}
const run = (screens: number, more: boolean, fromTop = false) => readThrough<RTItem>(deps(screens), { look: 0, read: { ok: true, items: [item(1)], more } }, { fromTop });
type Stuck = SweepOutcome & { stuck?: boolean };

describe("W4: there is more and the page does not move", () => {
  it.each([false, true])("no step moves: stuck (from the top: %s)", async (fromTop) => {
    const out = (await run(0, true, fromTop)) as Stuck;
    expect(out.results.map((r) => r.label)).toEqual(["1"]);
    expect(out.stuck).toBe(true);
  });
  it("a page that moves: not set", async () => {
    const out = (await run(2, true)) as Stuck;
    expect(out.results).toHaveLength(3);
    expect(out.stuck).toBeFalsy();
  });
  it("a page that says there is no more: not set", async () => expect(((await run(0, false)) as Stuck).stuck).toBeFalsy());

  const said = (o: Partial<Stuck>) => sweepSummary({ results: [{ label: "1", answer: "x", filled: false }], missed: [], onCard: true, ...o } as SweepOutcome, false);
  it.each([false, true])("what he says (read only: %s): only what is on the screen, never a plain Done", (readOnly) => {
    const s = said({ readOnly, stuck: true });
    expect(s).toMatch(/\b(only|just)\b[^.]*\bread\b|\bread\b[^.]*\b(only|just)\b/i);
    expect(s).toMatch(/on (the|your|this) screen/i);
    expect(s).not.toMatch(/^Done\./);
    expect(s).not.toContain("—");
  });
  it("without it, the words are as before", () => {
    expect(said({ stuck: false })).toBe(said({}));
    expect(said({})).toBe("Done. 1 answer on the card for you to type in.");
  });
  it("sweepCore hands it on to the app", async () => {
    const o = (await sweepCore(
      {
        plan: async () => ({ ok: true, more: true, items: [item(1)] }),
        through: async () => ({ results: [{ label: "1", answer: "A1", filled: false }], missed: [], stuck: true }) as SweepOutcome,
        fill: async () => false,
        scroll: async () => false,
        top: async () => {},
        stopped: () => false,
      },
      { fill: false }
    )) as Stuck;
    expect(o.stuck).toBe(true);
  });
});

describe("W6: what is not on the screen is said, not made up", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ANTHROPIC_API_KEY;
  });
  it.each([true, false])("the rule is in the request only when showing (showing: %s)", async (show) => {
    let sent = "";
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    vi.stubGlobal("fetch", async (_u: string, init: { body: string }) => {
      sent = init.body;
      return new Response(JSON.stringify({ content: [{ type: "tool_use", name: "worksheet", input: { questions: [] } }], usage: {} }), { status: 200 });
    });
    await sweepPlan("aGk=", { width: 1280, height: 800 }, [], "", "", { show });
    const system = (JSON.parse(sent).system as { text: string }[]).map((s) => s.text).join("");
    if (show) {
      expect(system).toMatch(/not on the screen/i);
      expect(system).toMatch(/missing/i);
    } else expect(system).not.toMatch(/not on the screen/i); // (filling: byte for byte as before, sweepSamePlace S6)
  });
});
