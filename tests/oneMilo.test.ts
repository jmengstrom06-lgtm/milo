import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bubbleOnScreen, drawnOnScreen, NOT_HOME, readWhere, screenNeeds, spotFor, type HomeWhere } from "../src/renderer/oneMilo";
import { DOORS } from "../src/renderer/MiloCard";

const at = (p: Partial<HomeWhere> = {}): HomeWhere => ({ ...NOT_HOME, here: true, front: true, ...p });
const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

describe("one Milo: home or the screen, never both", () => {
  it("home closed, hidden or never opened: he is on the screen", () => expect(drawnOnScreen(NOT_HOME)).toBe(true));
  it("drawn in home: not on the screen, even while a card needs him (home walks him out first)", () => expect(drawnOnScreen(at())).toBe(false));
  it("his work brings him out, whatever window is in front", () => {
    expect(screenNeeds({ work: true, talk: false }, at())).toBe(true);
    expect(screenNeeds({ work: true, talk: false }, at({ front: false }))).toBe(true);
  });
  it("talking brings him out only when the student is in another app", () => {
    expect(screenNeeds({ work: false, talk: true }, at())).toBe(false);
    expect(screenNeeds({ work: false, talk: true }, at({ front: false }))).toBe(true);
  });
  it("nothing going on: home keeps him", () => expect(screenNeeds({ work: false, talk: false }, at({ front: false }))).toBe(false));
  it("his words are hidden on the screen only when they can be read in the home in front", () => {
    expect(bubbleOnScreen(at({ reads: true }), true)).toBe(false);
    expect(bubbleOnScreen(at({ reads: false }), true)).toBe(true);
    expect(bubbleOnScreen(at({ reads: true, front: false }), true)).toBe(true);
    expect(bubbleOnScreen({ ...at({ reads: true }), here: false }, true)).toBe(true);
  });
  it("a line home never got (I stopped listening) always shows on the screen", () => expect(bubbleOnScreen(at({ reads: true }), false)).toBe(true));
  it("in home he has no spot on the screen, so clicks reach the app underneath", () => {
    const r = { x: 10, y: 20, width: 120, height: 140 };
    expect(spotFor(NOT_HOME, r)).toEqual(r);
    expect(spotFor(at(), r).width).toBe(0);
    expect(spotFor(at(), r).x).toBeLessThan(-9000);
  });
});

describe("the message between the two windows", () => {
  it("only a real where message counts", () => {
    for (const bad of [null, undefined, "where", {}, { kind: "do", item: {} }]) expect(readWhere(bad)).toBeNull();
  });
  it("a broken one means he is not in home, so he can't vanish from both", () => {
    expect(readWhere({ kind: "where" })).toEqual(NOT_HOME);
    expect(readWhere({ kind: "where", here: "yes", front: 1 })).toEqual(NOT_HOME);
  });
  it("is read before anything else: an unknown message from home means do it for me", () => {
    const app = read("src/renderer/App.tsx");
    const from = app.indexOf("window.milo.home.onAction((a) => {");
    const body = app.slice(from, app.indexOf("void doItForMeRef.current(a.item)", from));
    expect(from).toBeGreaterThan(0);
    expect(body.indexOf("if (where) return setHome(where)")).toBeGreaterThan(0);
    expect(body.indexOf("if (where) return setHome(where)")).toBeLessThan(body.indexOf("homeQuietUntil"));
  });
  it("a home that closes or crashes gives him back to the screen", () => {
    const home = read("src/main/home.ts");
    expect(home).toMatch(/on\("closed", \(\) => \{\s*win = null;\s*onGone\(\);/);
    expect(home).toMatch(/render-process-gone", \(\) => onGone\(\)/);
    expect(read("src/main/main.ts")).toContain('kind: "where", here: false');
  });
  it("the mic sign and Watching are never hidden with his body", () => {
    const app = read("src/renderer/App.tsx");
    for (const cls of ["mic-live", "watch-pill"]) {
      const i = app.indexOf(`className={\`${cls}`) > 0 ? app.indexOf(`className={\`${cls}`) : app.indexOf(`className="${cls}"`);
      expect(i).toBeGreaterThan(0);
      expect(app.slice(i - 160, i)).not.toContain("drawnOnScreen");
    }
  });
});

describe("the card when you click Milo", () => {
  it("has exactly the four doors Jake approved", () => expect(DOORS.map((d) => d.name)).toEqual(["Snap", "Look", "Talk", "Home"]));
  it("quit stays one click away in the Mac menu bar", () => expect(read("src/main/appshell.ts")).toContain('label: "Quit Milo"'));
});
