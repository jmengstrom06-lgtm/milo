// PR C "clicks" (live test Dec 22: "I can't tap anywhere on the screen unless I tap on Milo first").
// C1: the pure rules (src/renderer/clickable.ts). C2: App's REAL cursor code (hover, openChat and the click guard
// effect, lifted out of App.tsx) run with a fake window, document and clock. C3: the overlay window's options.
//
// What the wiring needs from App.tsx:
//   import { clickGuard, ... } from "./clickable";
//   const pickingRef = useRef(false); pickingRef.current = !!picking;
//   useEffect(() => { ...; const clickGuardTick = () => {...}; ...; return () => {...}; }, [hover]);
// The effect may use only: window, document, setInterval, clearInterval, setTimeout, clearTimeout, performance, Date,
// clickGuard, overMilo, isControl, hover, lastHover, pickingRef, bb. Anything else it needs lives inside the effect.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APP = readFileSync(resolve(ROOT, "src/renderer/App.tsx"), "utf8");
const MAIN = readFileSync(resolve(ROOT, "src/main/main.ts"), "utf8");

// a path in a variable: while the module does not exist, each test fails by itself instead of the whole file
const MODULE = resolve(ROOT, "src/renderer/clickable.ts");
type Lib = {
  overMilo: (el: unknown) => boolean;
  isControl: (el: unknown) => boolean;
  clickGuard: (s: { at: { x: number; y: number } | null; buttons: number; on: boolean; pointAt: unknown; view?: { width: number; height: number } }) => "release" | "catch" | null;
};
const lib = async (): Promise<Lib> => (await import(/* @vite-ignore */ MODULE)) as unknown as Lib;

// ---- a small fake element tree --------------------------------------------------------------------------------------
type El = { tagName: string; nodeName: string; localName: string; id: string; attrs: Record<string, string>; parentElement: El | null; closest: (sel: string) => El | null; getAttribute: (k: string) => string | null; getBoundingClientRect: () => { x: number; y: number; left: number; top: number; right: number; bottom: number; width: number; height: number } };
function matches(el: El, part: string): boolean {
  const m = /^([a-z0-9]*)(?:\[([\w-]+)=['"]?([^'"\]]*)['"]?\])?$/i.exec(part.trim());
  if (!m) throw new Error(`fake closest(): unsupported selector "${part}"`);
  const [, tag, attr, val] = m;
  return (!tag || el.localName === tag.toLowerCase()) && (!attr || el.attrs[attr] === val);
}
function node(tag: string, parent: El | null = null, attrs: Record<string, string> = {}, size = { width: 100, height: 40 }): El {
  const el: El = {
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    id: attrs.id ?? "",
    attrs,
    parentElement: parent,
    getAttribute: (k) => attrs[k] ?? null,
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, right: size.width, bottom: size.height, ...size }),
    closest: (sel) => {
      for (let n: El | null = el; n; n = n.parentElement) if (sel.split(",").some((p) => matches(n as El, p))) return n;
      return null;
    },
  };
  return el;
}
const html = node("html");
const body = node("body", html);
const root = node("div", body, { id: "root" });
const card = node("div", root); // the Got it card
const cardText = node("div", card);
const goButton = node("button", card);
const goLabel = node("b", goButton);
const miloWrap = node("div", root);
const panel = node("div", root); // a side panel with a live web page inside
const webPage = node("webview", panel);
// the fake window is 1440 x 900
const VIEW = { width: 1440, height: 900 };
const scrim = node("button", node("div", root), {}, VIEW); // the ring's old scrim: a button as big as the window
const bigDialog = node("div", root, { role: "dialog" }, VIEW);
const inBigDialog = node("p", bigDialog);
const buttonInBigDialog = node("button", bigDialog);
const fullPanel = node("div", root, { role: "dialog" }, { width: VIEW.width - 32, height: VIEW.height - 32 }); // a panel at "full"

// ---- C1 --------------------------------------------------------------------------------------------------------------
describe("C1 clickable.ts", () => {
  it("overMilo: nothing, the page itself and #root are not Milo", async () => {
    const { overMilo } = await lib();
    for (const el of [null, html, body, root]) expect(overMilo(el)).toBe(false);
  });
  it("overMilo: anything else is Milo", async () => {
    const { overMilo } = await lib();
    for (const el of [card, cardText, goButton, goLabel, miloWrap]) expect(overMilo(el)).toBe(true);
  });
  it("isControl: every kind of control, and anything inside one", async () => {
    const { isControl } = await lib();
    const controls = [
      ...["button", "a", "input", "textarea", "select"].map((t) => node(t, root)),
      node("div", root, { contenteditable: "true" }),
      node("div", root, { role: "button" }),
      node("div", root, { role: "dialog" }),
      node("div", root, { role: "menu" }),
    ];
    for (const c of controls) {
      expect(isControl(c), `${c.localName} ${JSON.stringify(c.attrs)}`).toBe(true);
      expect(isControl(node("span", c))).toBe(true);
    }
  });
  it("isControl: plain things and nothing are not", async () => {
    const { isControl } = await lib();
    for (const el of [null, html, body, root, card, cardText, node("div", root, { role: "status" }), node("div", root, { contenteditable: "false" })]) expect(isControl(el)).toBe(false);
  });

  const at = { x: 10, y: 10 };
  it("release: on, no button held, and the spot is unknown or not over Milo", async () => {
    const { clickGuard } = await lib();
    expect(clickGuard({ at: null, buttons: 0, on: true, pointAt: null })).toBe("release");
    for (const pointAt of [null, html, body, root]) expect(clickGuard({ at, buttons: 0, on: true, pointAt })).toBe("release");
  });
  it("never release while a button is held (a drag)", async () => {
    const { clickGuard } = await lib();
    for (const buttons of [1, 2, 4]) {
      expect(clickGuard({ at, buttons, on: true, pointAt: body })).toBeNull();
      expect(clickGuard({ at: null, buttons, on: true, pointAt: null })).toBeNull();
    }
  });
  it("on and over Milo: leave it", async () => {
    const { clickGuard } = await lib();
    for (const pointAt of [card, cardText, goButton, miloWrap]) expect(clickGuard({ at, buttons: 0, on: true, pointAt })).toBeNull();
  });
  it("catch: off, spot known, over a control", async () => {
    const { clickGuard } = await lib();
    expect(clickGuard({ at, buttons: 0, on: false, pointAt: goButton })).toBe("catch");
    expect(clickGuard({ at, buttons: 0, on: false, pointAt: goLabel })).toBe("catch");
  });
  it("off otherwise: null", async () => {
    const { clickGuard } = await lib();
    for (const pointAt of [null, body, root, card, cardText]) expect(clickGuard({ at, buttons: 0, on: false, pointAt })).toBeNull();
    expect(clickGuard({ at: null, buttons: 0, on: false, pointAt: goButton })).toBeNull();
  });
});

describe("K1 clickGuard never catches on a window-sized element", () => {
  const at = { x: 10, y: 10 };
  const ask = async (pointAt: El) => (await lib()).clickGuard({ at, buttons: 0, on: false, pointAt, view: VIEW });
  it("a button as big as the window (a scrim) is not caught", async () => {
    expect(await ask(scrim)).toBeNull();
  });
  it("nor is something inside a window-sized dialog", async () => {
    expect(await ask(inBigDialog)).toBeNull();
    expect(await ask(bigDialog)).toBeNull();
  });
  it("a real button inside it, and a panel almost as big as the window, are caught", async () => {
    expect(await ask(buttonInBigDialog)).toBe("catch");
    expect(await ask(fullPanel)).toBe("catch");
    expect(await ask(goButton)).toBe("catch");
  });
});

// ---- lifting App's code ----------------------------------------------------------------------------------------------
/** The end (index of the closing bracket) of the bracket opened at `open`. Skips strings, templates, comments, regexes. */
function closing(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === "\\") i++;
      continue;
    }
    if (c === "/" && s[i + 1] === "/") { i = s.indexOf("\n", i); continue; }
    if (c === "/" && s[i + 1] === "*") { i = s.indexOf("*/", i) + 1; continue; }
    if (c === "/" && /[(,=:[!&|?{};]\s*$/.test(s.slice(Math.max(0, i - 40), i))) {
      for (i++; i < s.length && s[i] !== "/"; i++) if (s[i] === "\\") i++;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") { if (--depth === 0) return i; }
  }
  throw new Error("unbalanced source");
}
/** The function passed first to the hook call that opens at `call` ("useEffect(" or "useCallback("). */
function hookFn(call: number): string {
  const open = APP.indexOf("(", call);
  const inner = APP.slice(open + 1, closing(APP, open));
  const deps = /,\s*\[[^\[\]]*\]\s*,?\s*$/.exec(inner);
  return deps ? inner.slice(0, deps.index) : inner;
}
function build<T>(fnSource: string, scope: Record<string, unknown>): T {
  const js = transformSync(`const __f = ${fnSource};`, { loader: "ts", target: "es2022" }).code;
  return new Function(...Object.keys(scope), `${js}\nreturn __f;`)(...Object.values(scope)) as T;
}
function callbackNamed(name: string): string {
  const i = APP.indexOf(`const ${name} = useCallback(`);
  if (i < 0) throw new Error(`App.tsx has no "const ${name} = useCallback("`);
  return hookFn(APP.indexOf("useCallback(", i));
}
function guardEffect(): string {
  const tick = APP.indexOf("const clickGuardTick");
  if (tick < 0) throw new Error('App.tsx has no "const clickGuardTick": the click guard is not wired');
  const call = APP.lastIndexOf("useEffect(", tick);
  if (call < 0 || closing(APP, APP.indexOf("(", call)) < tick) throw new Error("clickGuardTick must be declared inside its own useEffect");
  return hookFn(call);
}

async function harness() {
  const real = await lib();
  const effectSource = guardEffect();
  // Three separate listener lists (window, document, documentElement), walked like the real DOM: capture from the
  // window down, then back up only if the event bubbles. removeEventListener must name the same capture flag.
  type L = (e: unknown) => void;
  type Target = "window" | "document" | "documentElement";
  const listeners: Record<Target, { type: string; fn: L; capture: boolean }[]> = { window: [], document: [], documentElement: [] };
  const captureOf = (o?: boolean | { capture?: boolean }) => (typeof o === "boolean" ? o : !!o?.capture);
  const on = (t: Target) => ({
    addEventListener: (type: string, fn: L, o?: boolean | { capture?: boolean }) => {
      const capture = captureOf(o);
      if (!listeners[t].some((l) => l.type === type && l.fn === fn && l.capture === capture)) listeners[t].push({ type, fn, capture });
    },
    removeEventListener: (type: string, fn: L, o?: boolean | { capture?: boolean }) => {
      const capture = captureOf(o);
      listeners[t] = listeners[t].filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
    },
  });
  const bubbling = new Set(["mousemove", "mousedown", "mouseup", "mouseover", "dragenter", "dragover", "drop", "dragend"]);
  /** `swallowed`: a handler inside the page calls stopPropagation at the element, so nothing bubbles up to us */
  const emit = (type: string, target: El, e: Record<string, unknown>, swallowed = false) => {
    let stopped = false;
    const ev = { type, target, preventDefault() {}, stopPropagation() { stopped = true; }, ...e };
    const run = (t: Target, capture: boolean | null) => {
      if (!stopped) listeners[t].filter((l) => l.type === type && (capture === null || l.capture === capture)).forEach((l) => l.fn(ev));
    };
    run("window", true);
    run("document", true);
    if (target.localName === "html") run("documentElement", null);
    else run("documentElement", true);
    if (!bubbling.has(type) || swallowed) return;
    if (target.localName !== "html") run("documentElement", false);
    run("document", false);
    run("window", false);
  };

  const sent: boolean[] = [];
  const logs: [string, Record<string, unknown>][] = [];
  // the screen: each element sits at its own spot; elementFromPoint answers what is there NOW
  const spots = new Map<El, { x: number; y: number }>();
  const layout = new Map<string, El>();
  const spot = (el: El) => spots.get(el) ?? spots.set(el, { x: 100 + spots.size * 50, y: 200 }).get(el)!;
  const elementFromPoint = (x: number, y: number) => layout.get(`${x},${y}`) ?? body;
  const vanish = (el: El) => void layout.set(`${spot(el).x},${spot(el).y}`, body);
  const timers = {
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
    clearInterval: (t: ReturnType<typeof setInterval>) => clearInterval(t),
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  };
  const window = { ...timers, ...on("window"), innerWidth: 1440, innerHeight: 900, milo: { setClickable: (on: boolean) => void sent.push(on) } };
  const documentElement = { ...html, ...on("documentElement") };
  const document = { ...on("document"), documentElement, body, elementFromPoint };

  const lastHover = { current: { on: false, at: 0 } };
  const pickingRef = { current: false };
  const hover = build<(on: boolean) => void>(callbackNamed("hover"), { window, lastHover, Date });
  const openChat = build<() => void>(callbackNamed("openChat"), {
    setChatOpen: () => {}, setMessages: () => {}, chatTuckRef: { current: null }, say: async () => {}, setBubble: () => {}, setMood: () => {},
    hover, setTimeout: timers.setTimeout, inputRef: { current: null },
  });
  const effect = build<() => void | (() => void)>(effectSource, {
    window, document, ...timers, performance: { now: () => Date.now() }, Date,
    clickGuard: real.clickGuard, overMilo: real.overMilo, isControl: real.isControl,
    hover, lastHover, pickingRef, bb: (ev: string, data: Record<string, unknown> = {}) => void logs.push([ev, data]),
  });
  const cleanup = effect();

  const at = (el: El) => {
    const p = spot(el);
    layout.set(`${p.x},${p.y}`, el);
    return { clientX: p.x, clientY: p.y };
  };
  const mouse = (type: string, under: El, buttons = 0, swallowed = false) => emit(type, under, { ...at(under), buttons, button: 0 }, swallowed);
  return {
    sent, logs, vanish, pickingRef, hover, openChat,
    cleanup: () => void (typeof cleanup === "function" && cleanup()),
    move: (under: El, buttons = 0, swallowed = false) => mouse("mousemove", under, buttons, swallowed),
    over: (under: El) => mouse("mouseover", under),
    down: (under: El, swallowed = false) => mouse("mousedown", under, 1, swallowed),
    up: (under: El) => mouse("mouseup", under, 0),
    /** a drag event (no mouse events come while a file is dragged) */
    drag: (type: "dragenter" | "dragover" | "drop" | "dragend", under: El) => emit(type, under, { ...at(under), buttons: 1, button: 0 }),
    leaveWindow: () => emit("mouseleave", html, { clientX: -1, clientY: -1, buttons: 0, relatedTarget: null }),
    /** the cursor steps off one element inside the page (mouseleave does not bubble) */
    leaveElement: (el: El) => emit("mouseleave", el, { ...at(el), buttons: 0 }),
    listenerCount: () => listeners.window.length + listeners.document.length + listeners.documentElement.length,
    wait: (ms: number) => void vi.advanceTimersByTime(ms),
    /** what main was last told: true = the whole screen's clicks go to Milo's window */
    clickable: () => sent[sent.length - 1] ?? false,
    guardLogs: () => logs.filter(([ev]) => ev === "click_guard"),
  };
}

describe("C2 the click guard in App", () => {
  let h: Awaited<ReturnType<typeof harness>> | null = null;
  const start = async () => (h = await harness());
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    h?.cleanup();
    h = null;
    vi.useRealTimers();
  });

  /** the cursor is on the Got it card and the card's onMouseEnter has made the window clickable */
  const onCard = async () => {
    const x = await start();
    x.move(goButton);
    x.hover(true);
    x.wait(1000);
    expect(x.clickable()).toBe(true);
    return x;
  };

  it("App takes clickGuard from ./clickable and tells it when the area picker is up", () => {
    expect(APP).toMatch(/import\s*\{[^}]*\bclickGuard\b[^}]*\}\s*from\s*"\.\/clickable"/);
    expect(APP).toMatch(/pickingRef\.current\s*=\s*!!picking\b/);
  });

  it("(a) a card that vanishes under a still cursor releases the screen within 300 ms", async () => {
    const x = await onCard();
    x.vanish(goButton); // the card removed itself: no mouse event, no mouseleave
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("a card that stays under a still cursor keeps the window clickable", async () => {
    const x = await onCard();
    x.wait(10_000);
    expect(x.clickable()).toBe(true);
  });

  it("(b) opening the chat with the cursor elsewhere releases the screen", async () => {
    const x = await start();
    x.move(body);
    x.openChat();
    expect(x.clickable()).toBe(true);
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("(b) opening the chat before the mouse ever moved releases the screen", async () => {
    const x = await start();
    x.openChat();
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("(c) leaving Milo with the chat open releases the screen at once", async () => {
    const x = await start();
    x.move(miloWrap);
    x.hover(true); // Milo's onMouseEnter; with the chat open his onMouseLeave says nothing
    x.move(body);
    expect(x.clickable()).toBe(false);
  });

  it("the cursor leaving the window makes the spot unknown: released", async () => {
    const x = await onCard();
    x.leaveWindow(); // elementFromPoint would still answer with the card
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("(d) a button under the cursor is clickable again after clicks were turned off under it", async () => {
    const x = await onCard();
    x.hover(false); // Milo starts working: the cursor never left the button
    expect(x.clickable()).toBe(false);
    x.move(goLabel);
    expect(x.clickable()).toBe(true);
  });

  it("(d) moving over a plain part of a card, or over nothing, does not catch", async () => {
    const x = await start();
    x.move(cardText);
    x.move(body);
    x.wait(1000);
    expect(x.sent).not.toContain(true);
  });

  it("(e) a drag in progress is never released, and is released once the button is up", async () => {
    const x = await start();
    x.move(goButton);
    x.hover(true);
    x.down(goButton);
    x.move(body, 1);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
    x.up(body);
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("(e) a press that has not moved yet counts as held", async () => {
    const x = await onCard();
    x.down(goButton);
    x.vanish(goButton);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
  });

  it("(e) the full-screen area picker is never released, even with the cursor outside the window", async () => {
    const x = await onCard();
    x.pickingRef.current = true;
    x.leaveWindow();
    x.move(body);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
    x.pickingRef.current = false;
    x.wait(300);
    expect(x.clickable()).toBe(false);
  });

  it("(f) a release right after hover(true) goes through, and the next hover(true) is not swallowed", async () => {
    const x = await start();
    x.move(goButton);
    x.hover(true);
    x.wait(10);
    x.move(body);
    expect(x.clickable()).toBe(false);
    x.wait(10);
    x.hover(true); // a panel's onMouseEnter, well inside 400 ms
    expect(x.clickable()).toBe(true);
  });

  it("(g) logs at most once per 5 s, and only a kind", async () => {
    const x = await start();
    for (let i = 0; i < 10; i++) {
      x.move(goButton);
      x.hover(true);
      x.move(body); // release
      x.move(goButton); // catch
      x.wait(100);
    }
    expect(x.guardLogs()).toHaveLength(1);
    x.wait(5000);
    x.move(goButton);
    x.hover(true);
    x.move(body);
    expect(x.guardLogs()).toHaveLength(2);
    for (const [, data] of x.guardLogs()) {
      expect(Object.keys(data)).toEqual(["kind"]);
      expect(["release", "catch"]).toContain(data.kind);
    }
  });

  it("K1: moving over a window-sized button never takes the screen", async () => {
    const x = await start();
    x.move(scrim);
    x.move(inBigDialog);
    x.wait(1000);
    expect(x.sent).not.toContain(true);
    x.move(buttonInBigDialog);
    expect(x.clickable()).toBe(true);
  });

  /** a file dragged from another app onto Milo: the page sees drag events only (his onDragOver calls hover(true)) */
  const fileOverMilo = async () => {
    const x = await start();
    x.drag("dragenter", miloWrap);
    x.drag("dragover", miloWrap);
    x.hover(true);
    return x;
  };

  it("K3: a file dragged past Milo is let through as soon as it is not over him", async () => {
    const x = await fileOverMilo();
    x.drag("dragover", body);
    x.wait(200);
    expect(x.clickable()).toBe(false);
    for (let i = 0; i < 10; i++) {
      x.drag("dragover", body);
      x.wait(100);
    }
    expect(x.clickable()).toBe(false);
  });

  it("K3: while the file is over Milo he keeps catching", async () => {
    const x = await fileOverMilo();
    for (let i = 0; i < 40; i++) {
      x.drag("dragover", miloWrap);
      x.wait(50);
    }
    expect(x.clickable()).toBe(true);
    x.wait(3000); // held still, no more events
    expect(x.clickable()).toBe(true);
  });

  it("K6: a file that comes in from outside the window is found by its drag events (no stale or unknown spot)", async () => {
    const x = await start();
    x.move(body);
    x.leaveWindow();
    x.drag("dragenter", miloWrap);
    x.hover(true);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
  });

  for (const end of ["drop", "dragend"] as const) {
    it(`K6: a native drag swallows the mouseup: ${end} ends the held button`, async () => {
      const x = await onCard();
      x.down(goButton);
      x.drag("dragover", goButton);
      x.drag(end, goButton);
      x.vanish(goButton);
      x.wait(300);
      expect(x.clickable()).toBe(false);
    });
  }

  it("K6: going into a web page inside a panel sends only mouseover: the panel is not released", async () => {
    const x = await start();
    x.move(body); // the last mousemove was on the see-through page
    x.over(webPage);
    x.hover(true); // the panel's onMouseEnter
    x.wait(2000);
    expect(x.clickable()).toBe(true);
  });

  it("K6: stepping off one element inside the window does not forget where the cursor is", async () => {
    const x = await onCard();
    x.leaveElement(goLabel);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
  });

  it("K6: a panel that stops the event still counts (capture)", async () => {
    const x = await start();
    x.move(body);
    x.move(goButton, 0, true);
    expect(x.clickable()).toBe(true);
    x.hover(false);
    x.wait(500);
    x.down(goButton, true); // held: never released, even once the spot is empty
    x.hover(true);
    x.vanish(goButton);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
  });

  it("K6: main turned clicks off while the page still thinks they are on: a panel's mouse move turns them on again", async () => {
    const x = await onCard(); // the page says on; main (Milo's hands) may have set the window to pass through since
    const before = x.sent.length;
    x.wait(500);
    x.hover(true); // the panel's onMouseMove (K2)
    expect(x.sent.slice(before)).toEqual([true]);
  });

  it("the effect cleans up after itself", async () => {
    const x = await start();
    x.cleanup();
    expect(x.listenerCount()).toBe(0);
    x.hover(true);
    x.move(body);
    x.wait(2000);
    expect(x.clickable()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ---- C3 --------------------------------------------------------------------------------------------------------------
describe("C3 the overlay window (source shape)", () => {
  const from = MAIN.indexOf("function createOverlay()");
  const fn = MAIN.slice(from, closing(MAIN, MAIN.indexOf("{", from)) + 1);
  const options = (platform: string): Record<string, unknown> => {
    const open = fn.indexOf("{", fn.indexOf("new BrowserWindow("));
    return build<() => Record<string, unknown>>(`() => (${fn.slice(open, closing(fn, open) + 1)})`, {
      workArea: { x: 0, y: 0, width: 1440, height: 900 }, path: { join: (...p: string[]) => p.join("/") }, __dirname: "/app", process: { platform, env: {} },
    })();
  };
  it("takes the first click (acceptFirstMouse)", () => {
    for (const p of ["darwin", "win32", "linux"]) expect(options(p).acceptFirstMouse).toBe(true);
  });
  it("is a panel on the Mac only", () => {
    expect(options("darwin").type).toBe("panel");
    expect(options("win32").type).toBeUndefined();
    expect(options("linux").type).toBeUndefined();
  });
  it("is still focusable, frameless and hidden from screenshots", () => {
    expect(options("darwin")).toMatchObject({ focusable: true, frame: false, transparent: true });
    expect(fn).toContain("overlay.setContentProtection(true)");
  });
});
