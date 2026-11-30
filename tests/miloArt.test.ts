import { describe, expect, it } from "vitest";
import { frameFor } from "../src/renderer/MiloArt";
import { poseFor } from "../src/renderer/Milo";
import { homePose } from "../src/renderer/home/MiloFrog";

describe("Milo's art frames", () => {
  it("talking swaps the mouth on idle and happy", () => {
    expect(frameFor("idle", true, true, false)).toBe("talk");
    expect(frameFor("idle", true, false, false)).toBe("idle");
    expect(frameFor("happy", true, true, false)).toBe("talk");
  });
  it("other poses keep their picture while he talks", () => expect(frameFor("write", true, true, false)).toBe("write"));
  it("blinks only when idle and quiet", () => {
    expect(frameFor("idle", false, false, true)).toBe("blink");
    expect(frameFor("think", false, false, true)).toBe("think");
    expect(frameFor("idle", true, false, true)).toBe("idle");
  });
  it("sleep keeps his eyes shut", () => expect(frameFor("sleep", false, false, false)).toBe("blink"));
});

describe("every mood has a pose", () => {
  it("overlay moods", () => {
    expect(poseFor("celebrating")).toBe("celebrate");
    expect(poseFor("writing")).toBe("write");
    expect(poseFor("studying")).toBe("write");
    expect(poseFor("thinking")).toBe("think");
    expect(poseFor("pointing")).toBe("point");
    expect(poseFor("walking")).toBe("idle");
  });
  it("Home base moods", () => {
    expect(homePose("wave")).toBe("wave");
    expect(homePose("sleep")).toBe("sleep");
    expect(homePose("worried")).toBe("think");
    expect(homePose("listen")).toBe("idle");
  });
});
