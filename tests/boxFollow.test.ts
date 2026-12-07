import { describe, expect, it } from "vitest";
import { BoxFollower, GONE_MS, IDLE_MS, MOVING_MS, PAGE_CHANGED_LINE, placed, scrollBackLine, scrollToPartLine, seen } from "../src/renderer/boxFollow";
import { moveBox, sameShape } from "../src/main/pageFollow";

// Dec 7, Jake's run: box on part A, he scrolled, the box was hidden for good and B and C got no box. $0, no screen.
import fs0 from "node:fs";
const app0 = fs0.readFileSync("src/renderer/App.tsx", "utf8");
const P = { x: 100, y: 300, width: 800, height: 400 }; // the problem when the lesson looked
const A = { x: 110, y: 310, width: 780, height: 80 };
const C = { x: 110, y: 510, width: 780, height: 90 };
const at = (dy: number, dx = 0) => ({ ...P, x: P.x + dx, y: P.y + dy });
const found = (dy: number, settled: boolean, ms = 60) => ({ found: true, from: P, to: at(dy), partial: false, settled, ms });
const gone = (settled: boolean) => ({ found: false, from: P, to: null, settled, ms: 90 });

describe("every part's box moves with the page", () => {
  it("after a scroll of 137, parts A and C are both drawn 137 higher (next / go back / part C use the same rule)", () => {
    const f = new BoxFollower();
    f.on(found(-137, false), 1000);
    expect(placed(A, f.view.map)).toEqual({ ...A, y: A.y - 137 });
    expect(placed(C, f.view.map)).toEqual({ ...C, y: C.y - 137 });
    expect(f.view.gone).toBe(false);
  });
  it("three scroll positions in a row: the box is right at each", () => {
    const f = new BoxFollower();
    for (const dy of [-40, -180, 95]) {
      f.on(found(dy, false), 0);
      f.on(found(dy, true), 0);
      expect(placed(A, f.view.map).y).toBe(A.y + dy);
      expect(f.view.moving).toBe(false);
    }
  });
  it("a zoom (same shape, bigger): the parts scale with the problem", () => {
    const to = { x: 50, y: 200, width: 1000, height: 500 };
    expect(sameShape(P, to)).toBe(true);
    expect(placed(A, { from: P, to })).toEqual({ x: 62.5, y: 212.5, width: 975, height: 100 });
    expect(moveBox(A, P, to)).toEqual(placed(A, { from: P, to }));
  });
  it("a different shape (the text wrapped differently) is not a zoom: the parts can't be trusted", () => {
    expect(sameShape(P, { x: 0, y: 0, width: 500, height: 600 })).toBe(false);
  });
  it("no answer from main yet: the boxes are where the lesson put them", () => {
    expect(placed(A, null)).toBe(A);
  });
});

// Dec 7, Jake (11:45am): "I scrolled so half the problem was cut off. It didn't stay on B." The problem was cut off
// by the browser's toolbar. Main now says which part of the problem can be seen; a box is drawn only inside it.
describe("half of the problem is cut off: the box stays on the part that can be seen", () => {
  const B = { x: 110, y: 400, width: 780, height: 90 };
  it("part B can be seen: its box stays on it, moved with the page", () => {
    const f = new BoxFollower();
    // scrolled up 250: the problem's top is at 50, and the toolbar hides it down to 180 (its top 130 pt)
    f.on({ found: true, from: P, to: at(-250), vis: { top: 180, bottom: 450 }, partial: true, settled: true }, 0);
    expect(seen(placed(B, f.view.map), f.view.vis)).toEqual({ ...B, y: 150 + 30, height: 60 }); // B sits at 150..240: the part below the toolbar is boxed
    expect(seen(placed(C, f.view.map), f.view.vis)).toEqual({ ...C, y: 260 });
  });
  it("part A is under the toolbar: no box there at all (never a box over the toolbar), and the line says where to scroll", () => {
    const f = new BoxFollower();
    f.on({ found: true, from: P, to: at(-250), vis: { top: 180, bottom: 450 }, partial: true, settled: true }, 0);
    expect(seen(placed(A, f.view.map), f.view.vis)).toBeNull(); // A would be at 60..140
    expect(scrollToPartLine("A")).toBe("Scroll to part A");
    expect(app0).toMatch(/const partUnseen = !!lesson && !!box && followOn && !boxStale && !pageChanged && !shownBox && !pageView\.moving;/);
    expect(app0).toMatch(/partUnseen \? scrollToPartLine\(partLabel\(plan, partIdx\)\)/);
  });
  it("it scrolls back into full view: every box whole again", () => {
    const f = new BoxFollower();
    f.on({ found: true, from: P, to: at(-250), vis: { top: 180, bottom: 450 }, partial: true, settled: true }, 0);
    f.on({ found: true, from: P, to: at(-20), vis: null, partial: false, settled: false }, 300);
    expect(seen(placed(A, f.view.map), f.view.vis)).toEqual({ ...A, y: A.y - 20 });
  });
  it("gone, then back: what could be seen before is forgotten", () => {
    const f = new BoxFollower();
    f.on({ found: true, from: P, to: at(-250), vis: { top: 180, bottom: 450 }, partial: true, settled: true }, 0);
    f.on(gone(true), 300);
    expect(f.view.vis).toBeNull();
  });
});

describe("while it moves, when it stops", () => {
  it("moving: faded, and looked at again soon; stopped: solid, and the log has scroll_stop then box_redrawn", () => {
    const f = new BoxFollower();
    expect(f.on(found(0, true), 0)).toEqual({ next: IDLE_MS, log: [] });
    const a = f.on(found(-60, false), 300);
    expect(a.next).toBe(MOVING_MS);
    expect(f.view.moving).toBe(true);
    expect(placed(A, f.view.map).y).toBe(A.y - 60); // it follows while it moves
    f.on(found(-120, false), 420);
    const c = f.on(found(-120, true, 70), 540);
    expect(f.view.moving).toBe(false);
    expect(c.next).toBe(IDLE_MS);
    expect(c.log.map((l) => l[0])).toEqual(["scroll_stop", "box_redrawn"]);
    // the box was in its final place within one fast look of the stop: under 300 ms
    expect((c.log[1][1] as { ms: number }).ms).toBeLessThan(300);
  });
});

describe("how long the box can have been out of place is measured, not assumed", () => {
  it("one jump from a still page: at most the time since the look before it", () => {
    const f = new BoxFollower();
    f.on(found(0, true), 1000);
    f.on(found(-300, false), 1000 + IDLE_MS + 40); // (40 ms: the look itself)
    const c = f.on(found(-300, true), 1000 + IDLE_MS + 40 + MOVING_MS + 40);
    expect(c.log[1]).toEqual(["box_redrawn", { after: "scroll", ms: IDLE_MS + 40 }]);
    expect(IDLE_MS + 40).toBeLessThan(300);
  });
  it("a slow look shows up as a slow redraw (the report fails it over 300 ms)", () => {
    const f = new BoxFollower();
    f.on(found(0, true), 0);
    f.on(found(-50, false), 200);
    f.on(found(-90, false), 650); // this look took far too long
    const c = f.on(found(-90, true), 800);
    expect((c.log[1][1] as { ms: number }).ms).toBe(450);
  });
});

describe("the problem is not on screen", () => {
  it("no box (never a box in the wrong place), then the hint once it has stayed gone", () => {
    const f = new BoxFollower();
    f.on(found(0, true), 0);
    const a = f.on(gone(false), 300);
    expect(f.view).toMatchObject({ gone: true, hint: false });
    expect(a.log.map((l) => l[0])).toEqual(["box_offscreen"]);
    expect(a.next).toBe(GONE_MS);
    f.on(gone(true), 900);
    expect(f.view).toMatchObject({ gone: true, hint: true });
  });
  it("it comes back by itself when they scroll back, where it is now", () => {
    const f = new BoxFollower();
    f.on(found(0, true), 0);
    f.on(gone(false), 300);
    f.on(gone(true), 900);
    const b = f.on(found(-20, false), 1500);
    expect(f.view).toMatchObject({ gone: false, hint: false });
    expect(placed(C, f.view.map).y).toBe(C.y - 20);
    expect(b.log.map((l) => l[0])).toEqual(["box_redrawn"]);
  });
  it("'look again' found it somewhere else: the boxes go there", () => {
    const f = new BoxFollower();
    f.on(gone(true), 0);
    const log = f.relocated(P, at(50, 30), 2000);
    expect(f.view).toMatchObject({ gone: false, hint: false });
    expect(placed(A, f.view.map)).toEqual({ ...A, x: A.x + 30, y: A.y + 50 });
    expect(log[0][0]).toBe("box_redrawn");
  });
  it("the lines", () => {
    expect(scrollBackLine("37")).toBe("Scroll back to problem 37");
    expect(scrollBackLine("Problem 4")).toBe("Scroll back to Problem 4");
    expect(scrollBackLine("")).toBe("Scroll back to the problem");
    expect(PAGE_CHANGED_LINE).toBe("The page changed. Want me to look again?");
  });
});

describe("watching is cheap", () => {
  it("the cost goes in the log: checks, and the share of one core", () => {
    const f = new BoxFollower();
    for (let t = 0; t < 60_000; t += IDLE_MS) {
      f.on(found(0, true, 5), t);
      f.took(280, true);
    }
    const c = f.cost(60_000)!;
    expect(c[0]).toBe("box_watch");
    const n = 60_000 / IDLE_MS;
    // (5 CPU ms per quiet look, 4 looks a second = 2%; each look took 280 ms on the clock: the screenshot)
    expect(c[1]).toEqual({ checks: n, quick: n, ms: n * 5, cpu_pct: 2, look_ms: 280, look_max_ms: 280 });
  });
});

// The wiring (source shape): what the app and the main process must keep doing.
import fs from "node:fs";
describe("wiring: the box follows on the Mac, and a picture is only ever sent on the student's own move", () => {
  const app = fs.readFileSync("src/renderer/App.tsx", "utf8");
  const main = fs.readFileSync("src/main/main.ts", "utf8");
  const check = main.slice(main.indexOf('ipcMain.handle("milo:region-check"'), main.indexOf('ipcMain.handle("milo:region-relocate"'));
  const reloc = main.slice(main.indexOf('ipcMain.handle("milo:region-relocate"'), main.indexOf("// The screen, captured early"));
  it("the box, the strip and the other-problem tags are all drawn where the problem is now", () => {
    expect(app).toMatch(/const shownBox = box \? seen\(placed\(box, pageView\.map\), pageView\.vis\) : null;/);
    expect(app).toMatch(/shownBox && <Highlight key=\{locked \? "locked" : "guess"\} box=\{shownBox\}/);
    expect(app).toMatch(/<PartStrip\s+box=\{shownBox\}/);
    expect(app).toMatch(/const ob = seen\(placed\(o\.box, pageView\.map\), pageView\.vis\);\s+if \(!ob\) return null;/);
  });
  it("the page is watched while a lesson's box is up, and the watch stops when the lesson ends", () => {
    expect(app).toMatch(/if \(!followOn\) return;[\s\S]{0,400}window\.milo\.regionCheck\(\)/);
    expect(app).toMatch(/window\.clearTimeout\(t\);/);
    const reset = app.slice(app.indexOf("const followReset = () => {"), app.indexOf("const applyFollow"));
    expect(reset).toMatch(/setFollowOn\(false\)/);
    expect(reset).toMatch(/follower\.current\.cost\(/); // (what it cost goes in the log)
  });
  it("watching uses local screenshots only: no AI call, nothing sent", () => {
    expect(check).not.toMatch(/locateProblem|teachFromScreen|streamLesson|focusFor|callTool|fetch\(/);
    expect(check.match(/captureScreen\(true\)/g)?.length).toBe(2); // ONE screenshot per check (the other is the old blank-patch path)
    expect(check).toMatch(/followStill\(fol, patchOf\(cap\.shot, fol\)\)/); // the cheap question first
  });
  it("'look again' (the one call that sends a picture) runs only from a tap or a lesson move, never from the watcher", () => {
    const calls = [...app.matchAll(/lookAgainRef\.current\("(\w+)"\)/g)].map((m) => m[1]).sort();
    expect(calls).toEqual(["nav", "tap"]);
    expect(app.match(/window\.milo\.regionRelocate\(\)/g)?.length).toBe(1);
    const watcher = app.slice(app.indexOf("if (!followOn) return;"), app.indexOf("const lookAgainRef"));
    expect(watcher).not.toMatch(/regionRelocate|lookAgainRef/);
    // a lesson move looks again only when it came from a click or a key: a spoken "next" (anyone in the room) never does
    expect(app).toMatch(/if \(byHand && follower\.current\.view\.gone\) void lookAgainRef\.current\("nav"\);/);
    expect(app).toMatch(/partCtl\.current\.nav\(ls\.nav\);/); // spoken (routed)
    expect(app).toMatch(/partCtl\.current\.nav\(nav\);\n    \};/); // spoken, heard on the Mac with no "Milo"
    expect(app.match(/\.nav\([^)]*, true\)/g)?.length).toBe(3); // Next, Back, the arrow keys
  });
  it("'look again' is at most once per 10 s, logs its cost, never photographs another app, and needs the same problem", () => {
    expect(main).toMatch(/const RELOCATE_MS = 10_000;/);
    expect(reloc).toMatch(/Date\.now\(\) - R\.relocAt < RELOCATE_MS\) return \{ ok: false, why: "too_soon" \}/);
    expect(reloc).toMatch(/bb\("cost", "extra_call", \{ why: "box_relocate", call: "locate" \}\)/);
    // the app check comes before any picture is taken, and fails closed: not known = no
    expect(reloc).toMatch(/if \(!R\.app \|\| !front \|\| front !== R\.app\) return \{ ok: false, why: R\.app && front \? "other_app" : "unknown_app" \};/);
    expect(reloc.indexOf('"unknown_app"')).toBeLessThan(reloc.indexOf("captureScreen("));
    expect(reloc).toMatch(/"other_problem"/);
    expect(reloc.match(/locateProblem\(/g)?.length).toBe(1);
  });
  it("'look again' never moves the boxes on a guess: no label or a new layout asks the student, and nothing is replaced", () => {
    const ask = reloc.slice(reloc.indexOf("if (!R.label || !label ||"), reloc.indexOf("// The picture is a few seconds old"));
    expect(ask).toMatch(/return \{ ok: true, changed: true \};/);
    expect(ask).not.toMatch(/R\.(box|fol|last|print) =/);
    // ...and where it puts the box is checked against a FRESH screenshot (the call took seconds)
    const place = reloc.slice(reloc.indexOf("// The picture is a few seconds old"));
    expect(place).toMatch(/follow\(fol, viewsOf\(fresh\.shot\)\)/);
    expect(place.indexOf('"moved_meanwhile"')).toBeLessThan(place.indexOf("R.box = box;"));
  });
  it("a new look forgets the last lesson's problem, and an answer that comes after 'look again' replaced the picture is dropped", () => {
    expect(main).toMatch(/ipcMain\.on\("milo:region-clear", \(\) => void \(regionEpoch\+\+, \(lessonRegion = null\)\)\);/);
    expect(main).toMatch(/if \(!cap\.ok \|\| epoch !== regionEpoch\) return \{ ok: false \};/); // a late region-set is dropped
    const reset = app.slice(app.indexOf("const followReset = () => {"), app.indexOf("const applyFollow"));
    expect(reset).toMatch(/window\.milo\.regionClear\?\.\(\);/);
    expect(check).toMatch(/const stale = \(\) => lessonRegion !== R \|\| R\.fol !== fol;/);
    expect(check.match(/if \(stale\(\)\) return SKIP;/g)?.length).toBe(1); // (skip: the box is left exactly as it is)
    expect(app).toMatch(/if \(rc && !rc\.skip\) \{/);
    // a lesson made earlier (one of a set, a retry) is followed too: main is told which problem is up
    expect(app).toMatch(/if \(opts\.preset && opts\.preset\.ok && opts\.preset\.box\) void window\.milo\.regionSet\?\.\(/);
    const set = main.slice(main.indexOf('ipcMain.handle("milo:region-set"'), main.indexOf("type RegionReply = "));
    // main passes on which part of the problem can be seen, in screen points
    expect(main).toMatch(/const vis = r\.found && r\.vis && to \? \{ top: to\.y \+ r\.vis\.y0 \/ R\.pxPerPt, bottom: to\.y \+ r\.vis\.y1 \/ R\.pxPerPt \} : null;/);
    expect(set).not.toMatch(/locateProblem|teachFromScreen|streamLesson|focusFor/); // local only
    expect(app).toMatch(/\}, \[followOn, followGen\]\);/);
  });
  it("the streamed lesson starts following when the box goes up, not only when the lesson ends", () => {
    expect(main).toMatch(/if \(ev\.kind === "located"\) setRegion\(shot, ev\.box, ev\.label, request\);/);
  });
});
