// The Copy buttons: Milo's own windows may put something on the clipboard by a click (never read it), no web page may,
// and a button says "Copied" only when it was. windowCare.ts and the components are the real ones; there is no browser
// here, so the components are run by a small stand-in for React's hooks.
import fs from "node:fs";
import React, { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { denyAll, onlyMilo } from "../src/main/windowCare";
import PocketView from "../src/renderer/kit/PocketView";
import { SweepSummary } from "../src/renderer/Sweep";
import { DiscussionCard } from "../src/renderer/WritingCards";

const src = (f: string) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

describe("who may use the clipboard", () => {
  const session = () => {
    const s = { ask: null as any, check: null as any };
    return { s, ses: { setPermissionRequestHandler: (f: any) => (s.ask = f), setPermissionCheckHandler: (f: any) => (s.check = f) } as any };
  };
  const asks = (s: any, wc: unknown, p: string, d: object = { isMainFrame: true }) => {
    let got: boolean | null = null;
    s.ask(wc, p, (v: boolean) => (got = v), d);
    return [got, s.check(wc, p, "file:///", d)];
  };
  const overlay = { getURL: () => "file:///Milo/index.html" }, home = { getURL: () => "file:///Milo/index.html#home" };
  const milo = () => {
    const b = session();
    onlyMilo(b.ses, () => [overlay as any, undefined, home as any]);
    return b.s;
  };
  it("both of Milo's own windows may write to it", () => {
    for (const w of [overlay, home]) expect(asks(milo(), w, "clipboard-sanitized-write")).toEqual([true, true]);
  });
  it("they may not read it (a write with no click asks for this one too)", () => {
    for (const w of [overlay, home]) expect(asks(milo(), w, "clipboard-read")).toEqual([false, false]);
  });
  it("a page that only looks like Milo's, a page inside his page, and no page at all get nothing", () => {
    const alike = { getURL: () => "file:///Milo/index.html#home" };
    for (const p of ["clipboard-sanitized-write", "clipboard-read"]) {
      expect(asks(milo(), alike, p)).toEqual([false, false]);
      expect(asks(milo(), home, p, { isMainFrame: false })).toEqual([false, false]);
      expect(asks(milo(), null, p)).toEqual([false, false]);
    }
  });
  it("the web pages in his panels get nothing", () => {
    const a = session();
    denyAll(a.ses);
    for (const p of ["clipboard-sanitized-write", "clipboard-read"]) expect(asks(a.s, {}, p)).toEqual([false, false]);
  });
  it("nothing else came with it", () => {
    for (const p of ["geolocation", "notifications", "deprecated-sync-clipboard-read", "fileSystem", "openExternal", "unknown"]) expect(asks(milo(), home, p)).toEqual([false, false]);
  });
});

// ---------- a component, run ----------
type Node = { type: string; props: any; kids: (Node | string)[] };
const SECRET = (React as any).__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;
function mount(el: any) {
  const kept = new Map<string, any[]>();
  let effects: (() => void)[] = [];
  const run = (type: any, props: any, at: string): any => {
    const mine = kept.get(at) ?? kept.set(at, []).get(at)!, before = SECRET.current;
    let i = 0;
    const slot = (make: () => any) => (mine.length > i ? mine[i++] : (mine.push(make()), mine[i++]));
    const memo = (make: () => any, deps?: any[]) => {
      const s = slot(() => ({}));
      if (!s.deps || !deps || deps.some((d, k) => !Object.is(d, s.deps[k]))) (s.v = make()), (s.deps = deps);
      return s.v;
    };
    const effect = (f: () => void, deps?: any[]) => void memo(() => effects.push(f), deps);
    SECRET.current = {
      useState: (first: any) => {
        const s = slot(() => ({ v: typeof first === "function" ? first() : first }));
        return [s.v, (s.set ??= (n: any) => void (s.v = typeof n === "function" ? n(s.v) : n))];
      },
      useRef: (v: any) => slot(() => ({ current: v })),
      useMemo: memo,
      useCallback: (f: any, deps: any[]) => memo(() => f, deps),
      useEffect: effect,
      useLayoutEffect: effect,
    };
    try {
      return type(props);
    } finally {
      SECRET.current = before;
    }
  };
  const draw = (n: any, at: string): (Node | string)[] => {
    if (n === null || n === undefined || typeof n === "boolean") return [];
    if (typeof n === "string" || typeof n === "number") return [String(n)];
    if (Array.isArray(n)) return n.flatMap((x, k) => draw(x, `${at}/${x?.key ?? k}`));
    if (typeof n.type === "function") return draw(run(n.type, n.props, `${at}/${n.type.name}`), `${at}/${n.type.name}`);
    if (typeof n.type === "string") return [{ type: n.type, props: n.props, kids: draw(n.props.children, `${at}/${n.type}`) }];
    return draw(n.props?.children, `${at}/f`);
  };
  const words = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(words).join(" "));
  const all = (n: Node | string): Node[] => (typeof n === "string" ? [] : [n, ...n.kids.flatMap(all)]);
  const now = () => {
    const t = draw(el, "");
    const todo = effects;
    effects = [];
    for (const f of todo) f();
    return t;
  };
  now();
  return {
    text: () => now().map(words).join(" "),
    click: async (name: string) => {
      const b = now().flatMap(all).find((x) => x.type === "button" && words(x).trim() === name);
      if (!b) throw new Error(`no button "${name}"`);
      b.props.onClick({});
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const NOT = /couldn't copy/i, YES = /\bCopied\b/;
let clip = "BEFORE", works = true;
beforeEach(() => {
  vi.useFakeTimers();
  (clip = "BEFORE"), (works = true);
  const write = async (t: string) => {
    if (!works) throw new DOMException("Write permission denied.", "NotAllowedError");
    clip = t;
  };
  vi.stubGlobal("navigator", { clipboard: { writeText: write } });
  vi.stubGlobal("window", {
    setTimeout,
    clearTimeout,
    milo: {
      copy: (t: string) => write(t).then(() => true),
      openUrl: () => {},
      kit: {
        pocket: async () => [{ id: "p1", text: "held words", from: "Chrome", at: 0 }],
        // (false: it isn't in the pocket any more)
        pocketCopy: async () => works && ((clip = "held words"), true),
      },
    },
  });
});
afterEach(() => (vi.unstubAllGlobals(), vi.useRealTimers()));

const post = () =>
  mount(
    createElement(DiscussionCard, {
      r: { ok: true, course: "Psych", topic: "Week 6", prompt: "", due: null, req: { minWords: 0, replies: 1 }, already: false, repliesOnly: false, url: "", voice: false, draft: { subject: "S", body: "My post.", replies: [{ parentId: 1, to: "Sarah", excerpt: "x", body: "My reply." }], checklist: [] } } as never,
      style: {},
      hover: () => {},
      busy: false,
      onChange: () => {},
      onPost: () => {},
      onClose: () => {},
    })
  );
const sweep = () => mount(createElement(SweepSummary, { s: { status: "done", results: [{ label: "1", answer: "4", filled: false }] } as never, style: {}, hover: () => {}, onClose: () => {} }));

describe("a Copy button says what happened", () => {
  it("the discussion card: copied, and it says so, then it is Copy again", async () => {
    const c = post();
    expect(c.text()).not.toMatch(YES);
    await c.click("Copy");
    expect(clip).toBe("My post.\n\nReply to Sarah:\nMy reply.");
    expect(c.text()).toMatch(YES);
    expect(c.text()).not.toMatch(NOT);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.text()).not.toMatch(YES);
    await c.click("Copy");
    expect(c.text()).toMatch(YES);
  });
  it("the discussion card: not copied, and it says that", async () => {
    works = false;
    const c = post();
    await c.click("Copy");
    expect(clip).toBe("BEFORE");
    expect(c.text()).toMatch(NOT);
    expect(c.text()).not.toMatch(YES);
  });
  it("the answers card: both roads", async () => {
    const a = sweep();
    await a.click("Copy all answers");
    expect([clip, YES.test(a.text()), NOT.test(a.text())]).toEqual(["1. 4", true, false]);
    (works = false), (clip = "BEFORE");
    const b = sweep();
    await b.click("Copy all answers");
    expect([clip, YES.test(b.text()), NOT.test(b.text())]).toEqual(["BEFORE", false, true]);
  });
  it("the pocket: both roads", async () => {
    for (const ok of [true, false]) {
      (works = ok), (clip = "BEFORE");
      const p = mount(createElement(PocketView, { version: 1, onDrop: () => {} }));
      await vi.advanceTimersByTimeAsync(0);
      await p.click("Copy");
      expect([clip, YES.test(p.text()), NOT.test(p.text())]).toEqual([ok ? "held words" : "BEFORE", ok, !ok]);
    }
  });
  it("Milo's own copy answers the page that asked (it used to be sent and forgotten)", () => {
    expect(src("src/main/preload.ts")).toMatch(/copy: \(text: string\) => ipcRenderer\.invoke\("milo:copy", text\)/);
    expect(src("src/main/main.ts")).toMatch(/ipcMain\.handle\("milo:copy",/);
  });
});
