// The window of a homework run (window spec, Dec 24): the pure choices of src/main/runWindow.ts. All in screen points.
// The list is front to back. No screen, no AI.
import { describe, expect, it } from "vitest";

type Rect = { x: number; y: number; width: number; height: number };
type Win = { id: number; app: string; title: string; box: Rect };
type RunWindow = {
  visibleWindows(list: Win[], screen: Rect): { win: Win; share: number }[];
  ownerOf(at: { x: number; y: number }, list: Win[]): Win | null;
  seesTwo(list: Win[] | null, front: Rect | null, screen: Rect): boolean;
  chooseWindow(questions: Rect[], list: Win[], front: string): Win | null;
  scrollSpot(win: Rect, list: Win[], id: number, frame?: Rect): { area: Rect; at: { x: number; y: number } } | null;
};
const path: string = "../src/main/runWindow"; // (not there yet: typecheck stays clean)
const load = async () => (await import(/* @vite-ignore */ path)) as RunWindow;

const r = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const w = (id: number, app: string, box: Rect): Win => ({ id, app, title: `title ${id}`, box });
// the numbers of the bug
const SCREEN = r(0, 0, 1710, 1107);
const HOME = w(1, "Google Chrome", r(0, 34, 855, 1010));
const CHAT = w(2, "Claude", r(855, 34, 855, 1010));
const Q = r(161, 438, 594, 107);
const onRight = (b: Rect): Rect => ({ ...b, x: b.x + 855 });
const FULL = w(3, "Preview", r(0, 34, 1710, 1073));
const SMALL = w(4, "Calculator", r(300, 340, 400, 300)); // over the middle of HOME
const BEHIND = w(5, "Notes", r(100, 100, 500, 500)); // all of it under HOME
const NOTES = w(6, "Notes", r(400, 200, 900, 700));
const area = (b: Rect) => b.width * b.height;
const share = (points: number) => points / area(SCREEN);
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const within = (p: { x: number; y: number }, b: Rect) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;

describe("visibleWindows", () => {
  const cases: [string, Win[], [number, number][]][] = [
    ["side by side", [CHAT, HOME], [[2, share(area(CHAT.box))], [1, share(area(HOME.box))]]],
    ["a window hidden behind another is left out", [HOME, BEHIND, CHAT], [[1, share(area(HOME.box))], [2, share(area(CHAT.box))]]],
    ["a small window on top: the one under it keeps the rest", [SMALL, HOME], [[4, share(area(SMALL.box))], [1, share(area(HOME.box) - area(SMALL.box))]]],
    ["overlapping: the back one has what still shows", [HOME, NOTES], [[1, share(area(HOME.box))], [6, share(area(NOTES.box) - overlap(NOTES.box, HOME.box))]]],
    ["partly off the screen: only what is on it", [w(7, "A", r(-400, 34, 855, 1010))], [[7, share(455 * 1010)]]],
    ["tiny (under 120 x 90) is left out", [w(8, "A", r(1600, 0, 100, 80)), HOME], [[1, share(area(HOME.box))]]],
    ["under 3% of the screen is left out", [w(9, "A", r(1000, 100, 200, 200)), HOME], [[1, share(area(HOME.box))]]],
    ["no window", [], []],
  ];
  it.each(cases)("%s", async (_n, list, want) => {
    const got = (await load()).visibleWindows(list, SCREEN);
    expect(got.map((g) => g.win.id)).toEqual(want.map(([id]) => id));
    got.forEach((g, i) => expect(g.share).toBeCloseTo(want[i][1], 2));
  });
});

describe("ownerOf", () => {
  const cases: [string, { x: number; y: number }, Win[], number | null][] = [
    ["left of two", { x: 400, y: 500 }, [CHAT, HOME], 1],
    ["right of two", { x: 1200, y: 500 }, [CHAT, HOME], 2],
    ["overlapping: the front one", { x: 500, y: 500 }, [NOTES, HOME], 6],
    ["overlapping, other order", { x: 500, y: 500 }, [HOME, NOTES], 1],
    ["the small window on top", { x: 500, y: 490 }, [SMALL, HOME], 4],
    ["beside the small window", { x: 100, y: 490 }, [SMALL, HOME], 1],
    ["no window there (menu bar)", { x: 500, y: 10 }, [CHAT, HOME], null],
  ];
  it.each(cases)("%s", async (_n, at, list, want) => expect((await load()).ownerOf(at, list)?.id ?? null).toBe(want));
});

describe("seesTwo", () => {
  const cases: [string, Win[], Rect | null, boolean][] = [
    ["side by side, the chat in front", [CHAT, HOME], CHAT.box, true],
    ["side by side, the homework in front", [HOME, CHAT], HOME.box, true],
    ["three windows", [SMALL, CHAT, HOME], SMALL.box, true],
    ["a small window on top of the homework", [SMALL, HOME], SMALL.box, true],
    ["one window", [HOME], HOME.box, false],
    ["the front one fills the screen", [FULL, CHAT, HOME], FULL.box, false],
    ["the other one is hidden", [HOME, BEHIND], HOME.box, false],
    ["the other one is tiny", [HOME, w(8, "A", r(1600, 0, 100, 80))], HOME.box, false],
  ];
  it.each(cases)("%s", async (_n, list, front, want) => expect((await load()).seesTwo(list, front, SCREEN)).toBe(want));
});

describe("chooseWindow: the questions choose", () => {
  const third = w(10, "Word", r(0, 560, 855, 500));
  const cases: [string, Rect[], Win[], string, number | null][] = [
    ["the bug: question left, the chat in front", [Q], [CHAT, HOME], "Claude", 1],
    ["mirrored: question right, the other in front", [onRight(Q)], [w(1, "Claude", HOME.box), w(2, "Google Chrome", CHAT.box)], "Claude", 2],
    ["most questions win over the front app", [Q, { ...Q, y: 600 }, onRight(Q)], [CHAT, HOME], "Claude", 1],
    ["a tie: the window of the front app, even behind", [Q, onRight(Q)], [CHAT, HOME], "Google Chrome", 1],
    // (Dec 24, F1) the frontmost is a chat: it does not win while the other window has a question
    ["a tie, no window of the front app: the frontmost", [Q, onRight(Q)], [CHAT, HOME], "Finder", 1],
    ["three windows", [r(100, 800, 300, 60), r(100, 900, 300, 60), onRight(Q)], [CHAT, third, HOME], "Claude", 10],
    ["overlapping: the frontmost at the question's middle", [r(500, 400, 200, 60)], [NOTES, HOME], "Google Chrome", 6],
    ["questions around a small window on top", [r(60, 120, 600, 80), r(60, 800, 600, 80)], [SMALL, HOME], "Calculator", 1],
    ["a hidden window is never chosen", [r(200, 200, 200, 60)], [HOME, BEHIND], "Notes", 1],
    ["one full screen window", [Q], [FULL], "Preview", 3],
    ["partly off the screen", [r(50, 400, 300, 60)], [CHAT, w(7, "A", r(-400, 34, 855, 1010))], "Claude", 7],
    ["a box across two windows: by its middle (left)", [r(600, 400, 400, 60)], [CHAT, HOME], "Claude", 1],
    ["a box across two windows: by its middle (right)", [r(700, 400, 400, 60)], [CHAT, HOME], "Google Chrome", 2],
    ["no question", [], [CHAT, HOME], "Claude", null],
  ];
  it.each(cases)("%s", async (_n, qs, list, front, want) => expect((await load()).chooseWindow(qs, list, front)?.id ?? null).toBe(want));
});

// Small follow-up (Dec 24): the window he works in, and a chat is no homework.
// Each row: the windows front to back as [app, questions in it], the front app, the place in that list of the one chosen.
type Row = [string, [string, number][], string, number | null];
const COLUMNS = [0, 570, 1140].map((x) => r(x, 34, 560, 1010)); // side by side, none over another
const pick = async (windows: [string, number][], front: string) => {
  const list = windows.map(([app], i) => w(i + 1, app, COLUMNS[i]));
  const qs = windows.flatMap(([, n], i) => Array.from({ length: n }, (_, k) => r(COLUMNS[i].x + 20, 80 + k * 90, 300, 40)));
  const got = (await load()).chooseWindow(qs, list, front);
  return got ? got.id - 1 : null;
};
const row = async (_n: string, windows: [string, number][], front: string, want: number | null) => expect(await pick(windows, front)).toBe(want);
const CHATS = ["Claude", "ChatGPT", "Messages", "Slack", "Discord", "WhatsApp", "Telegram", "Signal", "Messenger", "Microsoft Teams", "MSTeams", "Mail", "Microsoft Outlook", "Spark", "Terminal", "iTerm2"];

describe("chooseWindow F1: a chat, mail or terminal window is no homework", () => {
  it.each(CHATS)("%s in front with 9 lines: the homework with 1 question", async (app) => expect(await pick([[app, 9], ["Preview", 1]], app)).toBe(1));
  it.each(["CLAUDE", "claude", "chatgpt", "WHATSAPP", "microsoft teams", "msteams", "iterm2", "MAIL"])("any case: %s", async (app) => expect(await pick([[app, 9], ["Preview", 1]], app)).toBe(1));
  it.each<Row>([
    ["homework in front, 1 question against 9 chat lines", [["Preview", 1], ["Claude", 9]], "Preview", 0],
    ["neither in front: the chat's 9 lines still do not win", [["Claude", 9], ["Preview", 1]], "Finder", 1],
    ["two chats in front of the homework", [["Claude", 9], ["Slack", 5], ["Preview", 1]], "Slack", 2],
    ["only the chat has questions, it is in front", [["Claude", 9], ["Preview", 0]], "Claude", 0],
    ["only the chat has questions, the homework app is in front", [["Preview", 0], ["Claude", 9]], "Preview", 1],
    ["two chats only: the one he works in", [["Claude", 9], ["Slack", 2]], "Slack", 1],
    ["two chats only, neither in front: the most", [["Claude", 2], ["Slack", 9]], "Finder", 1],
    ["no question at all, a chat in front", [["Claude", 0], ["Preview", 0]], "Claude", null],
  ])("%s", row);
  // only the whole name counts
  it.each(["Claude Notes", "Slack Reader", "Mailbox", "My Terminal", "Signals and Systems", "Spark Notes"])("%s is no chat: in front it stays, behind it can win", async (app) => {
    expect(await pick([[app, 1], ["Preview", 9]], app)).toBe(0);
    expect(await pick([["Preview", 1], [app, 9]], "Finder")).toBe(1);
  });
});

describe("chooseWindow F2: the window he works in wins with one question", () => {
  it.each<Row>([
    ["in front with 1, another browser with 9", [["Google Chrome", 1], ["Safari", 9]], "Google Chrome", 0],
    ["in front with 3, another app with 4", [["Preview", 3], ["Word", 4]], "Preview", 0],
    ["his app is not the frontmost in the list", [["Safari", 9], ["Google Chrome", 1]], "Google Chrome", 1],
    ["three windows, his has the fewest", [["Word", 4], ["Safari", 6], ["Preview", 1]], "Preview", 2],
    ["two windows of his app: the one with more", [["Google Chrome", 1], ["Google Chrome", 3], ["Safari", 9]], "Google Chrome", 1],
    ["two windows of his app, a tie: the frontmost of them", [["Safari", 9], ["Google Chrome", 2], ["Google Chrome", 2]], "Google Chrome", 1],
    ["two windows of his app, one has none", [["Google Chrome", 0], ["Google Chrome", 1], ["Safari", 9]], "Google Chrome", 1],
    ["a chat behind it with more", [["Preview", 2], ["Claude", 9]], "Preview", 0],
    ["his window has none: the other one", [["Google Chrome", 0], ["Safari", 2]], "Google Chrome", 1],
    ["no question at all", [["Google Chrome", 0], ["Safari", 0]], "Google Chrome", null],
  ])("%s", row);
});

describe("chooseWindow F3: else the most questions, a tie goes to the frontmost", () => {
  it.each<Row>([
    ["no window of the front app: the most", [["Safari", 2], ["Preview", 5]], "Finder", 1],
    ["no window of the front app, a tie: the frontmost", [["Safari", 3], ["Preview", 3]], "Finder", 0],
    ["the front app has no question", [["Word", 0], ["Safari", 2], ["Preview", 5]], "Word", 2],
    ["the front app has no question, a tie", [["Word", 0], ["Safari", 3], ["Preview", 3]], "Word", 1],
    ["a chat in front is ruled out: the most of the others", [["Claude", 9], ["Safari", 2], ["Preview", 5]], "Claude", 2],
    ["a chat in front is ruled out, a tie: the frontmost of the others", [["Claude", 9], ["Safari", 3], ["Preview", 3]], "Claude", 1],
    ["a chat behind with the most", [["Safari", 1], ["Preview", 2], ["Messages", 9]], "Finder", 1],
    ["nobody knows the front app", [["Safari", 1], ["Preview", 2]], "", 1],
  ])("%s", row);
});

// R2 (Dec 24): a small window inside another one of the SAME app (a video call bubble, a popup) is not a window of its own
describe("chooseWindow: a bubble never wins against its own window", () => {
  const app = "Google Chrome";
  const big = w(1, app, r(0, 34, 855, 1010));
  const under = [r(60, 120, 200, 60), r(60, 220, 200, 60), r(400, 800, 200, 60)]; // two of three under the bubble
  const bubble = w(20, app, r(20, 80, 370, 260));
  const cases: [string, Win[], number][] = [
    ["inside, same app, under a quarter: the one below", [bubble, big], 1],
    ["at the other edge too", [w(21, app, r(0, 60, 420, 300)), big], 1],
    // (Dec 24, F2) the front app's window has a question: it wins, however many the other has
    ["another app: it is a window of its own", [w(22, "Zoom", bubble.box), big], 1],
    ["bigger than a quarter: a window of its own", [w(23, app, r(0, 34, 600, 500)), big], 23],
    ["not completely inside: a window of its own", [w(24, app, r(-30, 80, 370, 260)), big], 24],
  ];
  it.each(cases)("%s", async (_n, list, want) => expect((await load()).chooseWindow(under, list, app)?.id).toBe(want));
  it("all of them under the bubble: still the window below", async () => expect((await load()).chooseWindow(under.slice(0, 2), [bubble, big], "Finder")?.id).toBe(1));
  it("the pointer keeps off it", async () => {
    const m = await load(), list = [w(20, app, r(300, 440, 260, 200)), big], got = m.scrollSpot(big.box, list, 1)!;
    expect(m.ownerOf(got.at, list)?.id).toBe(1);
  });
});

describe("scrollSpot", () => {
  const middle = (b: Rect) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const cases: [string, Rect | undefined, Rect][] = [
    ["no frame: the window", undefined, HOME.box],
    ["a frame inside: the frame", r(100, 200, 500, 600), r(100, 200, 500, 600)],
    ["a frame outside: the window", onRight(r(100, 200, 500, 600)), HOME.box],
    ["a frame across: cut to the window", r(600, 200, 500, 600), r(600, 200, 255, 600)],
    ["a frame that is no real box: the window", r(100, 200, 5, 5), HOME.box],
  ];
  it.each(cases)("%s", async (_n, frame, want) => {
    const got = (await load()).scrollSpot(HOME.box, [CHAT, HOME], 1, frame);
    expect(got).toEqual({ area: want, at: middle(want) });
  });
  it("a small window over the middle: the nearest point where the homework is in front", async () => {
    const m = await load(), got = m.scrollSpot(HOME.box, [SMALL, HOME], 1)!;
    expect(got.area).toEqual(HOME.box);
    expect(m.ownerOf(got.at, [SMALL, HOME])?.id).toBe(1);
    expect(within(got.at, HOME.box)).toBe(true);
    expect(within(got.at, SMALL.box)).toBe(false);
    // nearest to the middle, not a far corner
    expect(Math.hypot(got.at.x - middle(HOME.box).x, got.at.y - middle(HOME.box).y)).toBeLessThan(350);
  });
  it("covered everywhere: null", async () => expect((await load()).scrollSpot(HOME.box, [FULL, HOME], 1)).toBeNull());
  it("not in the list any more: null", async () => expect((await load()).scrollSpot(HOME.box, [CHAT], 1)).toBeNull());
});
