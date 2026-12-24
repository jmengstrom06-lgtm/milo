// PR C "clicks", round 2: the leftover causes of "I can't tap anywhere" (K1 the app ring, K2 Milo's hands and the
// cards, K4 keyboard focus, K5 a crashed page). The real code is lifted out of App.tsx / main.ts / kitipc.ts and run
// with fakes; unknown names it reaches for become do-nothing stubs. Only the CSS is checked as source.
//
// Names the code must keep: App.tsx `const runTask = useCallback(`, `const openKit`, `const openKitVia`, the milo-wrap
// onClick, the Escape effect's `onKey`, and a NEW effect holding `const ringIdleClose` (the 12 s self-close).
// main.ts: `async function doTask(`, the block from `let pageClickable` to `ipcMain.handle("milo:ask"`,
// `function createOverlay()`, `setOverlayFocusable:` inline in registerKit. kitipc.ts: handle("kit:hold", ...).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "esbuild";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");
const APP = read("src/renderer/App.tsx");
const MAIN = read("src/main/main.ts");
const KITIPC = read("src/main/kitipc.ts");

// ---- lifting ---------------------------------------------------------------------------------------------------------
/** The index of the bracket that closes the one at `open`. Skips strings, templates, comments, regexes. */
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
function must(s: string, what: string, from = 0): number {
  const i = s.indexOf(what, from);
  if (i < 0) throw new Error(`source has no "${what}"`);
  return i;
}
/** The expression starting at `from`, up to the first "," ";" or closing bracket that isn't inside it. */
function exprAt(s: string, from: number): string {
  let i = from;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "{" || c === "[") i = closing(s, i);
    else if (c === '"' || c === "'" || c === "`") for (i++; i < s.length && s[i] !== c; i++) { if (s[i] === "\\") i++; }
    else if (",;)}]".includes(c)) break;
  }
  return s.slice(from, i);
}
/** `function name(...) { ... }` */
function fnDecl(s: string, head: string): string {
  const i = must(s, head);
  const params = closing(s, must(s, "(", i));
  return s.slice(i, closing(s, must(s, "{", params)) + 1);
}
/** `const name = (...) => { ... };` as the arrow alone */
function arrowNamed(s: string, name: string): string {
  return exprAt(s, must(s, "=", must(s, `const ${name} = `)) + 1).trim();
}
const js = (ts: string) => transformSync(ts, { loader: "ts", target: "es2022" }).code;
type Scope = Record<string, unknown>;
/** Run TS `code` and return `result`, with `scope` as its globals; any other unknown name is a do-nothing stub. */
function run<T>(code: string, scope: Scope, result: string): T {
  const stubs = new Map<string, unknown>();
  const env = new Proxy(scope, {
    has: (t, k) => typeof k === "string" && k !== "__env" && k !== "__f" && (k in t || !(k in globalThis)),
    get: (t, k) => {
      if (typeof k !== "string") return undefined;
      if (k in t) return t[k];
      return stubs.get(k) ?? stubs.set(k, vi.fn()).get(k);
    },
  });
  return new Function("__env", `with (__env) {\n${js(code)}\nreturn (${result});\n}`)(env) as T;
}
const lift = <T>(expr: string, scope: Scope) => run<T>(`const __f = ${expr};`, scope, "__f");

// ---- K1: the ring ------------------------------------------------------------------------------------------------------
describe("K1 the ring is never a full-screen click catcher (CSS)", () => {
  const css = read("src/renderer/styles.css");
  /** the last pointer-events the rules for exactly this selector leave (`all: unset` wipes what came before) */
  const pointerEvents = (selector: string): string | null => {
    let value: string | null = null;
    for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1].split(",").some((x) => x.trim() === selector)) continue;
      for (const d of m[2].split(";")) {
        const [k, v] = d.split(":").map((x) => x?.trim());
        if (k === "all") value = null;
        if (k === "pointer-events") value = v.replace(/\s*!important/, "");
      }
    }
    return value;
  };
  it("the ring and its scrim let the pointer through", () => {
    expect(pointerEvents(".kit-ring")).toBe("none");
    expect(pointerEvents(".kit-ring__scrim")).toBe("none");
  });
  it("its buttons take it", () => expect(pointerEvents(".kit-ring__btn")).toBe("auto"));
});

describe("K1 the ring closes", () => {
  it("on Escape, when it was opened after the key listener was set up (the chat's apps button)", () => {
    // React semantics: the effect runs again only when something in its deps list changed
    const keydown = APP.lastIndexOf("useEffect(", must(APP, 'window.addEventListener("keydown", onKey);'));
    const open = must(APP, "(", keydown);
    const inner = APP.slice(open + 1, closing(APP, open));
    const deps = /,\s*(\[[^\[\]]*\])\s*,?\s*$/.exec(inner)!;
    let handler: ((e: unknown) => void) | null = null;
    const setRingOpen = vi.fn();
    const window = { addEventListener: (_: string, f: (e: unknown) => void) => void (handler = f), removeEventListener: () => void (handler = null) };
    let last: unknown[] | null = null;
    let cleanup: (() => void) | undefined;
    const render = (ringOpen: boolean) => {
      const scope: Scope = { window, setRingOpen, ringOpen, ringOpenRef: { current: ringOpen }, speaking: false, lesson: null, researchQ: null, sweep: null, tool: null, quiz: null, brief: null, signIn: false, kitApp: null, closeLesson: undefined };
      const next = lift<unknown[]>(deps[1], scope);
      if (last && next.length === last.length && next.every((v, i) => Object.is(v, last![i]))) return scope;
      last = next;
      cleanup?.();
      cleanup = lift<() => () => void>(inner.slice(0, deps.index), scope)();
      return scope;
    };
    render(false);
    render(true);
    handler!({ key: "Escape" });
    expect(setRingOpen).toHaveBeenCalledWith(false);
  });

  /** App's onClick on Milo himself */
  const tapMilo = (over: Scope) => {
    const wrap = must(APP, 'className="milo-wrap"');
    const at = must(APP, "onClick={", wrap) + "onClick=".length;
    const scope: Scope = { setRingOpen: vi.fn(), setMenu: vi.fn(), closeChat: vi.fn(), speaking: false, interrupted: { current: false }, lesson: null, chatOpen: false, ringOpen: true, ...over };
    lift<(e: unknown) => void>(APP.slice(at + 1, closing(APP, at)), scope)({ stopPropagation() {}, preventDefault() {} });
    return scope as { setRingOpen: ReturnType<typeof vi.fn>; setMenu: ReturnType<typeof vi.fn> };
  };
  for (const [when, over] of [["", {}], [" while he is still saying the line", { speaking: true }], [" during a lesson", { lesson: {} }]] as const) {
    it(`on a second tap on Milo${when}, without opening his menu`, () => {
      const s = tapMilo(over);
      expect(s.setRingOpen).toHaveBeenCalledWith(false);
      expect(s.setMenu).not.toHaveBeenCalled();
    });
  }
  it("a tap with no ring up still opens the menu", () => expect(tapMilo({ ringOpen: false }).setMenu).toHaveBeenCalled());

  it("on picking an app", () => {
    for (const app of ["study", "notes", "sketch"]) {
      const setRingOpen = vi.fn();
      const scope: Scope = { setRingOpen, progress: { current: { answered() {} } }, lastAsk: { current: "" }, studyNow: () => null, researchQ: null, tool: null, kitRef: { current: { open() {} } }, toolHost: { current: {} }, bb: () => {} };
      scope.openKit = lift(arrowNamed(APP, "openKit"), scope);
      scope.runTool = (_h: unknown, _n: string, a: { request: string }) => (scope.openKit as (x: string, r: string) => void)("study", a.request);
      scope.openKitVia = lift(arrowNamed(APP, "openKitVia"), scope);
      const at = must(APP, "onPick={", must(APP, "<KitRing")) + "onPick=".length;
      lift<(a: string) => void>(APP.slice(at + 1, closing(APP, at)), scope)(app);
      expect(setRingOpen, app).toHaveBeenCalledWith(false);
    }
  });

  it("when a task starts (runTask)", async () => {
    const setRingOpen = vi.fn();
    const at = must(APP, "const runTask = useCallback(");
    const open = must(APP, "(", must(APP, "useCallback", at));
    const fn = exprAt(APP, open + 1);
    const task = vi.fn(async () => ({ ok: false, text: "no" }));
    const refs = Object.fromEntries(["runId", "pendingTask", "lastStepSay", "lastStepPoint", "retryHint", "blockedTask", "quietStop"].map((n) => [n, { current: n === "runId" ? 0 : null }]));
    const runTask = lift<(t: string) => Promise<boolean>>(fn, { ...refs, setRingOpen, window: { milo: { handsAccess: async () => true, task } } });
    await runTask("close this tab");
    expect(task).toHaveBeenCalled();
    expect(setRingOpen).toHaveBeenCalledWith(false);
  });

  describe("by itself after 12 s without the cursor over a button", () => {
    type El = { closest: (sel: string) => El | null; matches: (sel: string) => boolean };
    const el = (classes: string[], tag: string): El => {
      const one = (sel: string) => sel.split(",").some((p) => p.trim() === tag || classes.some((c) => p.trim() === `.${c}` || p.trim() === `${tag}.${c}`));
      const me: El = { matches: one, closest: (sel) => (one(sel) ? me : null) };
      return me;
    };
    const button = el(["kit-ring__btn"], "button");
    const empty = el([], "body");

    const ring = () => {
      const tick = must(APP, "const ringIdleClose");
      const call = APP.lastIndexOf("useEffect(", tick);
      const open = must(APP, "(", call);
      expect(closing(APP, open), "ringIdleClose is declared inside its own useEffect").toBeGreaterThan(tick);
      const fn = exprAt(APP, open + 1);
      const listeners = new Set<{ type: string; fn: (e: unknown) => void }>();
      const target = {
        addEventListener: (type: string, f: (e: unknown) => void) => void listeners.add({ type, fn: f }),
        removeEventListener: (type: string, f: (e: unknown) => void) => listeners.forEach((l) => l.type === type && l.fn === f && listeners.delete(l)),
      };
      let under = empty;
      const setRingOpen = vi.fn();
      const scope = (ringOpen: boolean): Scope => ({
        ringOpen, setRingOpen, hover: () => {},
        window: { ...target, setTimeout, clearTimeout, setInterval, clearInterval },
        document: { ...target, documentElement: target, elementFromPoint: () => under },
        setTimeout, clearTimeout, setInterval, clearInterval, Date, performance: { now: () => Date.now() },
      });
      const start = (ringOpen: boolean) => lift<() => void | (() => void)>(fn, scope(ringOpen))();
      const point = (on: El) => {
        under = on;
        for (const l of [...listeners]) if (l.type === "mousemove" || l.type === "mouseover") l.fn({ type: l.type, target: on, clientX: 5, clientY: 5, buttons: 0 });
      };
      return { start, point, setRingOpen };
    };
    const wait = (ms: number) => void vi.advanceTimersByTime(ms);
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(1_000_000);
    });
    afterEach(() => void vi.useRealTimers());

    it("an untouched ring closes at 12 s, not before", () => {
      const r = ring();
      r.start(true);
      wait(11_800);
      expect(r.setRingOpen).not.toHaveBeenCalled();
      wait(700);
      expect(r.setRingOpen).toHaveBeenCalledWith(false);
    });
    it("moving around empty space does not keep it open", () => {
      const r = ring();
      r.start(true);
      for (let i = 0; i < 13; i++) {
        r.point(empty);
        wait(1000);
      }
      expect(r.setRingOpen).toHaveBeenCalledWith(false);
    });
    it("a cursor resting on a button keeps it open; the 12 s start when it leaves", () => {
      const r = ring();
      r.start(true);
      wait(6000);
      r.point(button);
      wait(30_000);
      expect(r.setRingOpen).not.toHaveBeenCalled();
      r.point(empty);
      wait(11_000);
      expect(r.setRingOpen).not.toHaveBeenCalled();
      wait(2000);
      expect(r.setRingOpen).toHaveBeenCalledWith(false);
    });
    it("no ring, no timer; a closed ring leaves none behind", () => {
      const r = ring();
      r.start(false);
      expect(vi.getTimerCount()).toBe(0);
      const cleanup = r.start(true);
      expect(typeof cleanup).toBe("function");
      (cleanup as () => void)();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

// ---- main's clickable state ------------------------------------------------------------------------------------------
const CLICK_BLOCK = MAIN.slice(must(MAIN, "let pageClickable"), must(MAIN, 'ipcMain.handle("milo:ask"'));

/** A fake overlay window and the IPC the page talks to. `catching()` = the whole screen's clicks go to Milo. */
function fakeWindow() {
  let ignoring = true;
  const ipc = new Map<string, (e: unknown, a?: unknown) => void>();
  const handlers = new Map<string, (...a: unknown[]) => void>();
  const loads = vi.fn();
  const overlay = {
    setIgnoreMouseEvents: (v: boolean) => void (ignoring = v),
    setFocusable: vi.fn(), blur: vi.fn(), setAlwaysOnTop() {}, setVisibleOnAllWorkspaces() {}, setContentProtection() {},
    loadFile: loads, loadURL: loads, reload: loads,
    isDestroyed: () => false, isVisible: () => true, getBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    on() {},
    webContents: { on: (n: string, f: (...a: unknown[]) => void) => void handlers.set(n, f), once() {}, reload: loads, reloadIgnoringCache: loads, send() {}, setWindowOpenHandler() {}, isDestroyed: () => false },
  };
  const cursor = { x: 1000, y: 100 };
  return {
    overlay, loads, cursor, handlers,
    ipcMain: { on: (n: string, f: (e: unknown, a?: unknown) => void) => void ipc.set(n, f), handle() {} },
    screen: { getCursorScreenPoint: () => cursor, getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 }, bounds: { x: 0, y: 0, width: 1440, height: 900 } }) },
    page: (on: boolean) => ipc.get("milo:set-clickable")!({}, on),
    frog: (r: object) => ipc.get("milo:frog-rect")!({}, r),
    catching: () => !ignoring,
  };
}

describe("K2 doTask: clicks always come back", () => {
  type W = ReturnType<typeof fakeWindow>;
  const task = async (opts: { onThink?: (w: W, round: number) => void; onClick?: (w: W) => void } = {}) => {
    const w = fakeWindow();
    let round = 0;
    const seen = { duringClick: [] as boolean[] };
    const scope: Scope = {
      ipcMain: w.ipcMain, screen: w.screen, fakeOverlay: w.overlay,
      globalShortcut: { register() {}, unregister() {} },
      plan: () => ({ steps: [], rest: "" }),
      frontApp: async () => "Preview",
      bridgeConnected: () => false,
      captureScreen: async () => ({ ok: true, shot: { bounds: { x: 0, y: 0 }, workArea: { x: 0, y: 0 }, full: {}, pxPerPt: 1 } }),
      toJpeg: () => ({ b64: "", size: {}, k: 1 }),
      nextActions: async () => {
        opts.onThink?.(w, round);
        return { ok: true, data: round++ === 0 ? [{ action: "click", x: 50, y: 60, say: "there" }] : [{ action: "done", text: "Done." }] };
      },
      click: async () => {
        seen.duringClick.push(w.catching());
        opts.onClick?.(w);
      },
      sleep: async () => {},
    };
    const made = run<{ doTask: (t: string) => Promise<{ ok: boolean }> }>(
      `let overlay = fakeOverlay; let taskRunning = false; let taskAbort = false;\n${CLICK_BLOCK.replace(/setInterval\(/, "(() => 0)(")}\n${fnDecl(MAIN, "async function doTask(")}`,
      scope, "{ doTask }",
    );
    w.page(true); // the cursor is on the job card / Stop button
    expect(w.catching()).toBe(true);
    const result = await made.doTask("tick the box");
    return { w, result, seen };
  };

  it("his window passes his own click through", async () => {
    const { seen } = await task();
    expect(seen.duringClick).toEqual([false]);
  });
  it("after the click the card under the cursor is clickable again, with nothing new from the page", async () => {
    const thinking: boolean[] = [];
    const { w } = await task({ onThink: (w) => thinking.push(w.catching()) });
    expect(thinking).toEqual([true, true]);
    expect(w.catching()).toBe(true);
  });
  it("a click that throws gives clicks back too", async () => {
    const { w, result } = await task({ onClick: () => { throw new Error("no permission"); } });
    expect(result.ok).toBe(false);
    expect(w.catching()).toBe(true);
    w.page(false);
    w.page(true);
    expect(w.catching()).toBe(true); // the busy count went back down
  });
  it("while he thinks, the page can still take clicks (the Stop button)", async () => {
    const thinking: boolean[] = [];
    await task({ onThink: (w) => { w.page(false); w.page(true); thinking.push(w.catching()); } });
    expect(thinking).toEqual([true, true]);
  });
});

describe("K2 every card takes clicks back on a mouse move", () => {
  /** each JSX opening <div ...> whose onMouseEnter takes clicks */
  const takers = (file: string) => {
    const s = read(`src/renderer/${file}`);
    const out: string[] = [];
    for (const m of s.matchAll(/<div[\s\n]/g)) {
      let i = m.index! + 4;
      for (; i < s.length && s[i] !== ">"; i++) {
        if (s[i] === "{") i = closing(s, i);
        else if (s[i] === '"') i = s.indexOf('"', i + 1);
      }
      const tag = s.slice(m.index!, i);
      if (/onMouseEnter=\{[\s\S]*hover\(true\)/.test(tag)) out.push(tag);
    }
    return out;
  };
  const moves = (tag: string) => {
    const hover = vi.fn();
    const at = tag.indexOf("onMouseMove={");
    if (at < 0) return false;
    const open = at + "onMouseMove=".length;
    lift<(e: unknown) => void>(tag.slice(open + 1, closing(tag, open)), { hover, api: { hover } })({ preventDefault() {}, stopPropagation() {} });
    return hover.mock.calls.some((c) => c[0] === true);
  };
  const CARDS: [string, string, string[]][] = [
    ["JobCard", "JobCard.tsx", ["jb jb--"]],
    ["GamePlan card and pill", "GamePlan.tsx", ['"gp-pill"', "ON_SCREEN.gamePlan"]],
    ["RadarCard", "RadarCard.tsx", ["ON_SCREEN.radar} rd--"]],
    ["the lecture bar and its recording check", "App.tsx", ['"lec"', '"lec lec-ask"']],
    ["Feedback", "FeedbackPanel.tsx", ['"jb fb"']],
    ["WrongReport", "WrongReportPanel.tsx", ['"jb fb wr"']],
    ["Activity", "ActivityPanel.tsx", ['"jb act"']],
    ["LockIn hud, card and recap", "LockIn.tsx", ["ON_SCREEN.lockIn} ", '"lk-card"', "ON_SCREEN.lockInEnd"]],
  ];
  for (const [name, file, classes] of CARDS) {
    it(name, () => {
      for (const cls of classes) {
        const tag = takers(file).find((t) => t.includes(cls));
        expect(tag, `${file}: a div ${cls} that takes clicks on mouseenter`).toBeTruthy();
        expect(moves(tag!), `${file} ${cls}: onMouseMove calls hover(true)`).toBe(true);
      }
    });
  }
});

// ---- K4 ---------------------------------------------------------------------------------------------------------------
describe("K4 keyboard focus", () => {
  const focusable = () => {
    const overlay = { setFocusable: vi.fn(), blur: vi.fn() };
    const at = must(MAIN, "setOverlayFocusable:", must(MAIN, "registerKit({")) + "setOverlayFocusable:".length;
    return { overlay, set: lift<(on: boolean) => void>(exprAt(MAIN, at).trim(), { overlay }) };
  };
  it("turning focus off also blurs", () => {
    const { overlay, set } = focusable();
    set(false);
    expect(overlay.setFocusable).toHaveBeenLastCalledWith(false);
    expect(overlay.blur).toHaveBeenCalled();
  });
  it("turning it on does not blur", () => {
    const { overlay, set } = focusable();
    set(true);
    expect(overlay.setFocusable).toHaveBeenLastCalledWith(true);
    expect(overlay.blur).not.toHaveBeenCalled();
  });
  it("kit:hold restores focus even when the copy fails", async () => {
    const calls: boolean[] = [];
    const at = must(KITIPC, ",", must(KITIPC, 'handle("kit:hold"')) + 1;
    const hold = lift<(e: unknown) => Promise<unknown>>(exprAt(KITIPC, at).trim(), {
      d: { frontApp: async () => "Preview", setOverlayFocusable: (on: boolean) => void calls.push(on), pressKeys: async () => { throw new Error("no permission"); } },
      clipboard: { readText: () => "", writeText() {} }, load: () => [], save() {}, setTimeout,
    });
    await hold({}).catch(() => {});
    expect(calls).toEqual([false, true]);
  });
});

// ---- K5 ---------------------------------------------------------------------------------------------------------------
describe("K5 the overlay page dies", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => void vi.useRealTimers());

  const boot = () => {
    const w = fakeWindow();
    const create = run<() => void>(`let overlay = null;\n${CLICK_BLOCK}\n${fnDecl(MAIN, "function createOverlay()")}`, {
      ipcMain: w.ipcMain, screen: w.screen, BrowserWindow: function () { return w.overlay; }, path: { join: (...p: string[]) => p.join("/") },
      __dirname: "/app", process: { platform: "darwin", env: {} }, isDev: false, rec: null, performance: { now: () => Date.now() }, bb: () => {},
    }, "createOverlay");
    create();
    w.loads.mockClear();
    const gone = () => {
      const h = w.handlers.get("render-process-gone");
      expect(h, 'createOverlay listens for "render-process-gone" on the overlay').toBeTruthy();
      h!({}, { reason: "crashed", exitCode: 1 });
      vi.advanceTimersByTime(0);
    };
    return { w, gone };
  };

  it("gives the screen back at once", () => {
    const { w, gone } = boot();
    w.page(true);
    gone();
    expect(w.catching()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(w.catching()).toBe(false);
  });
  it("forgets where the frog was, even with the cursor resting on him", () => {
    const { w, gone } = boot();
    w.frog({ x: 900, y: 50, width: 200, height: 200 });
    vi.advanceTimersByTime(300);
    expect(w.catching()).toBe(true);
    gone();
    expect(w.catching()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(w.catching()).toBe(false);
  });
  it("reloads once, at most once a minute", () => {
    const { w, gone } = boot();
    gone();
    vi.advanceTimersByTime(1000);
    expect(w.loads).toHaveBeenCalledTimes(1);
    gone();
    vi.advanceTimersByTime(30_000);
    gone();
    vi.advanceTimersByTime(1000);
    expect(w.loads).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    gone();
    vi.advanceTimersByTime(1000);
    expect(w.loads).toHaveBeenCalledTimes(2);
  });
});
