import { describe, expect, it } from "vitest";
import { blendsWithMilo, scarfColor, SCHOOLS } from "../src/renderer/schools";

const by = (id: string) => SCHOOLS.find((s) => s.id === id)!;
describe("Milo's school scarf", () => {
  it("purple schools get their second color so the scarf shows on his purple body", () => {
    expect(scarfColor(by("tcu"))).toBe("#FFFFFF");
    expect(scarfColor(by("kstate"))).toBe("#FFFFFF");
    expect(scarfColor(by("lsu"))).toBe("#FDD023");
    expect(scarfColor(by("northwestern"))).toBe("#FFFFFF");
  });
  it("everyone else gets their main color", () => {
    expect(scarfColor(by("texas"))).toBe("#BF5700");
    expect(scarfColor(by("baylor"))).toBe("#154734");
    expect(scarfColor(by("tamu"))).toBe("#500000");
  });
  it("only purples count as blending in", () => {
    expect(blendsWithMilo("#4D1979")).toBe(true);
    expect(["#BF5700", "#00205B", "#000000", "#FFFFFF", "#154734"].some(blendsWithMilo)).toBe(false);
  });
  it("every school has two valid colors and a unique id", () => {
    expect(new Set(SCHOOLS.map((s) => s.id)).size).toBe(SCHOOLS.length);
    for (const s of SCHOOLS) for (const c of s.colors) expect(c).toMatch(/^#[0-9A-F]{6}$/i);
  });
});
