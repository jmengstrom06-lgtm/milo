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
  clickGuard: (s: { at: { x: number; y: number } | null; buttons: number; on: boolean; pointAt: unknown }) => "release" | "catch" | null;
};
const lib = async (): Promise<Lib> => (await import(/* @vite-ignore */ MODULE)) as unknown as Lib;

// ---- a small fake element tree --------------------------------------------------------------------------------------
type El = { tagName: string; nodeName: string; localName: string; id: string; attrs: Record<string, string>; parentElement: El | null; closest: (sel: string) => El | null; getAttribute: (k: string) => string | null };
function matches(el: El, part: string): boolean {
  const m = /^([a-z0-9]*)(?:\[([\w-]+)=['"]?([^'"\]]*)['"]?\])?$/i.exec(part.trim());
  if (!m) throw new Error(`fake closest(): unsupported selector "${part}"`);
  const [, tag, attr, val] = m;
  return (!tag || el.localName === tag.toLowerCase()) && (!attr || el.attrs[attr] === val);
}
function node(tag: string, parent: El | null = null, attrs: Record<string, string> = {}): El {
  const el: El = {
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    localName: tag.toLowerCase(),
    id: attrs.id ?? "",
    attrs,
    parentElement: parent,
    getAttribute: (k) => attrs[k] ?? null,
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
  type L = (e: unknown) => void;
  const listeners = new Map<string, Set<L>>();
  const add = (type: string, fn: L) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn);
  const remove = (type: string, fn: L) => void listeners.get(type)?.delete(fn);
  const emit = (type: string, e: Record<string, unknown>) => [...(listeners.get(type) ?? [])].forEach((fn) => fn({ type, preventDefault() {}, stopPropagation() {}, ...e }));

  const sent: boolean[] = [];
  const logs: [string, Record<string, unknown>][] = [];
  const screen = { under: body as El };
  const timers = {
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
    clearInterval: (t: ReturnType<typeof setInterval>) => clearInterval(t),
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
  };
  const window = { ...timers, addEventListener: add, removeEventListener: remove, innerWidth: 1440, innerHeight: 900, milo: { setClickable: (on: boolean) => void sent.push(on) } };
  const documentElement = { ...html, addEventListener: add, removeEventListener: remove };
  const document = { addEventListener: add, removeEventListener: remove, documentElement, body, elementFromPoint: () => screen.under };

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

  const mouse = (type: string, under: El, buttons = 0) => {
    screen.under = under;
    emit(type, { clientX: 300, clientY: 200, buttons, button: 0, target: under });
  };
  return {
    sent, logs, screen, pickingRef, hover, openChat,
    cleanup: () => void (typeof cleanup === "function" && cleanup()),
    move: (under: El, buttons = 0) => mouse("mousemove", under, buttons),
    down: (under: El) => mouse("mousedown", under, 1),
    up: (under: El) => mouse("mouseup", under, 0),
    leaveWindow: () => emit("mouseleave", { clientX: -1, clientY: -1, buttons: 0, target: documentElement, relatedTarget: null }),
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
    x.screen.under = body; // the card removed itself: no mouse event, no mouseleave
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
    x.screen.under = body;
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

  it("the effect cleans up after itself", async () => {
    const x = await start();
    x.cleanup();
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
