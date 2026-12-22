// A stand-in Gmail compose tab for the email tests, laid out like the real one (read from a real Chrome, Dec 22;
// addresses invented): the recipient row is collapsed, the real recipients are size-0 chips in div[name=to|cc|bcc],
// the words "To" and "Subject" are not in the page text, the Send button's label carries invisible marks, and a hidden
// input[name=draft] holds the draft's id. Behind it runs the SHIPPED extension/background.js (in a vm, on a fake
// chrome and a small fake DOM), so gmail_compose, click and new_tab are the code Jake's Chrome runs. A function sent
// into the page is re-read from its own source, as Chrome does: it can't use anything outside itself.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BACKGROUND = readFileSync(resolve(ROOT, "extension/background.js"), "utf8");

export const ME = "jake@tcu.edu";
export const TAB = 7;
export const DRAFT_ID = "#msg-a:r-1111222233334444555";
/** Gmail's own label on the real button (with its direction marks). */
export const SEND_LABEL = "Send \u202a(\u2318Enter)\u202c";

// ---- a small fake DOM ----------------------------------------------------------------------------------------------
type Node = El | string;
const camel = (s: string) => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export class El {
  attrs = new Map<string, string>();
  childNodes: Node[] = [];
  parentElement: El | null = null;
  value = "";
  clicks = 0;
  onClick: (() => void) | null = null;
  /** takes no room on screen (itself and everything in it): left out of innerText, rects are 0 */
  collapsed = false;
  constructor(public tag: string, attrs: Record<string, string> = {}, ...kids: (Node | null)[]) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    if (tag === "input") this.value = attrs.value ?? "";
    this.append(...kids);
  }
  append(...kids: (Node | null)[]) {
    for (const k of kids) {
      if (k === null) continue;
      if (typeof k !== "string") k.parentElement = this;
      this.childNodes.push(k);
    }
    return this;
  }
  get tagName() { return this.tag.toUpperCase(); }
  get nodeName() { return this.tagName; }
  get id() { return this.attrs.get("id") ?? ""; }
  get name() { return this.attrs.get("name") ?? ""; }
  get type() { return this.attrs.get("type") ?? (this.tag === "input" ? "text" : ""); }
  get title() { return this.attrs.get("title") ?? ""; }
  get ariaLabel() { return this.attrs.get("aria-label") ?? null; }
  get disabled() { return this.attrs.has("disabled"); }
  get isContentEditable() { return this.attrs.get("contenteditable") === "true"; }
  get children(): El[] { return this.childNodes.filter((c): c is El => c instanceof El); }
  getAttribute(n: string) { return this.attrs.has(n) ? this.attrs.get(n)! : null; }
  hasAttribute(n: string) { return this.attrs.has(n); }
  setAttribute(n: string, v: string) { this.attrs.set(n, String(v)); }
  removeAttribute(n: string) { this.attrs.delete(n); }
  get dataset(): Record<string, string> {
    return new Proxy({} as Record<string, string>, {
      get: (_t, k) => (typeof k === "string" ? this.attrs.get(`data-${kebab(k)}`) : undefined),
      set: (_t, k, v) => (this.attrs.set(`data-${kebab(String(k))}`, String(v)), true),
      has: (_t, k) => this.attrs.has(`data-${kebab(String(k))}`),
      ownKeys: () => [...this.attrs.keys()].filter((a) => a.startsWith("data-")).map((a) => camel(a.slice(5))),
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    });
  }
  private get isHidden(): boolean {
    return this.collapsed || this.attrs.get("type") === "hidden" || !!this.parentElement?.isHidden;
  }
  get textContent(): string { return this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  get innerText(): string {
    if (this.isHidden) return "";
    const block = (e: El) => !["span", "a", "input", "b"].includes(e.tag);
    let out = "";
    for (const c of this.childNodes) {
      if (typeof c === "string") out += c;
      else {
        const t = c.innerText;
        if (!t) continue;
        if (block(c) && out && !out.endsWith("\n")) out += "\n";
        out += t;
        if (block(c)) out += "\n";
      }
    }
    return out.replace(/\n$/, "");
  }
  getBoundingClientRect() {
    const w = this.isHidden ? 0 : 80;
    const h = this.isHidden ? 0 : 20;
    return { x: 10, y: 10, left: 10, top: 10, right: 10 + w, bottom: 10 + h, width: w, height: h };
  }
  getClientRects() { return this.isHidden ? [] : [this.getBoundingClientRect()]; }
  get offsetWidth() { return this.getBoundingClientRect().width; }
  get offsetHeight() { return this.getBoundingClientRect().height; }
  get offsetParent() { return this.isHidden ? null : this.parentElement; }
  checkVisibility() { return !this.isHidden; }
  all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]); }
  matches(sel: string) { return splitTop(sel, ",").some((s) => matchChain(this, chain(s))); }
  closest(sel: string): El | null {
    for (let e: El | null = this; e; e = e.parentElement) if (e.matches(sel)) return e;
    return null;
  }
  querySelectorAll(sel: string) { return this.all().filter((e) => e.matches(sel)); }
  querySelector(sel: string) { return this.querySelectorAll(sel)[0] ?? null; }
  getElementsByTagName(t: string) { return this.querySelectorAll(t); }
  contains(o: El | null): boolean { return !!o && (o === this || this.contains(o.parentElement)); }
  dispatchEvent() { return true; }
  focus() {}
  scrollIntoView() {}
  click() {
    this.clicks++;
    this.onClick?.();
  }
}
/** Split at top level: not inside [..], (..) or quotes. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q = "";
  let cur = "";
  for (const c of s) {
    if (q) {
      if (c === q) q = "";
    } else if (c === '"' || c === "'") q = c;
    else if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (!depth && c === sep) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
const chain = (s: string) => splitTop(s.replace(/\s*>\s*/g, ">").replace(/>/g, " > "), " ");
function matchChain(e: El, parts: string[]): boolean {
  if (!matchOne(e, parts[parts.length - 1])) return false;
  let rest = parts.slice(0, -1);
  if (!rest.length) return true;
  const direct = rest[rest.length - 1] === ">";
  if (direct) rest = rest.slice(0, -1);
  for (let p = e.parentElement; p; p = direct ? null : p.parentElement) if (matchChain(p, rest)) return true;
  return false;
}
function matchOne(e: El, sel: string): boolean {
  let s = sel;
  const take = (re: RegExp) => {
    const m = re.exec(s);
    if (m) s = s.slice(m[0].length);
    return m;
  };
  const tag = take(/^(\*|[a-zA-Z][\w-]*)/);
  if (tag && tag[1] !== "*" && tag[1].toLowerCase() !== e.tag) return false;
  while (s) {
    let m: RegExpExecArray | null;
    if ((m = take(/^#((?:\\.|[\w-])+)/))) {
      if (e.id !== m[1].replace(/\\/g, "")) return false;
    } else if ((m = take(/^\.([\w-]+)/))) {
      if (!(e.getAttribute("class") ?? "").split(/\s+/).includes(m[1])) return false;
    } else if ((m = take(/^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))\s*(i)?)?\s*\]/))) {
      const [, name, op, a, b, c, ci] = m;
      let have = e.getAttribute(name);
      if (have === null) return false;
      if (!op) continue;
      let want = a ?? b ?? c ?? "";
      if (ci) (have = have.toLowerCase()), (want = want.toLowerCase());
      const ok = op === "=" ? have === want : op === "^=" ? have.startsWith(want) : op === "$=" ? have.endsWith(want) : op === "*=" ? have.includes(want) : op === "~=" ? have.split(/\s+/).includes(want) : have === want || have.startsWith(`${want}-`);
      if (!ok) return false;
    } else if (s.startsWith(":not(")) {
      let depth = 0;
      let i = 4;
      for (; i < s.length; i++) if (s[i] === "(") depth++;
      else if (s[i] === ")" && !--depth) break;
      const inner = s.slice(5, i);
      s = s.slice(i + 1);
      if (e.matches(inner)) return false;
    } else throw new Error(`the fake DOM can't read the selector "${sel}"`);
  }
  return true;
}
const h = (tag: string, attrs: Record<string, string> = {}, ...kids: (Node | null)[]) => new El(tag, attrs, ...kids);

// ---- the compose ----------------------------------------------------------------------------------------------------
/** A chip: its address, or { id } = what data-hovercard-id holds (null = no such attribute). */
export type Chip = string | { id: string | null; name: string };
export type Compose = {
  to: Chip[];
  cc: Chip[];
  bcc: Chip[];
  typed: { to?: string; cc?: string; bcc?: string };
  subject: string;
  body: string;
  /** "" = no hidden draft input */
  draft: string;
  /** aria-labels of the buttons under the compose, in page order */
  buttons: string[];
  url: string;
  account: string;
  /** how many composes are on the page (0 = none) */
  composes: number;
  /** what a click on Send does */
  after: "sent" | "closed" | "nothing" | "hang" | "slow_sent" | "click_throws";
  /** the compose isn't drawn for this long after the tab opens */
  loadingMs: number;
  gone: boolean;
  /** an extension from before gmail_compose */
  oldExtension: boolean;
};
export const BUTTONS = [SEND_LABEL, "More send options", "Discard draft \u202a(\u2318\u21e7D)\u202c"];

const chipAddress = (c: Chip) => (typeof c === "string" ? c : (c.id ?? ""));
const chipName = (c: Chip) => (typeof c === "string" ? c.split("@")[0] : c.name);

class Tab {
  doc: El = h("html");
  private main = h("div", { role: "main" });
  private accountButton = h("a", { "aria-label": "", href: "https://accounts.google.com/" });
  private buttonEls = new Map<string, El>();
  sent = false;
  sentAt = 0;
  readonly born = Date.now();
  constructor(readonly id: number, public c: Compose, private onSend: () => void) {
    this.doc.append(h("body", {}, this.accountButton, this.main));
    this.draw();
  }
  private button(label: string, i: number) {
    const key = `${i}:${label}`;
    let b = this.buttonEls.get(key);
    if (!b) {
      const words = label.replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\s*\(.*\)$/, "");
      b = h("div", { role: "button", "aria-label": label }, /^(More send options|Discard draft)/.test(words) ? "" : words);
      if (/^send(\s*\(.*\))?$/i.test(label.replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim())) b.onClick = () => this.onSend();
      this.buttonEls.set(key, b);
    }
    return b;
  }
  private compose(): El {
    const c = this.c;
    const box = (name: "to" | "cc" | "bcc", label: string) => {
      const d = h(
        "div",
        { name },
        ...c[name].map((chip) => {
          const id = typeof chip === "string" ? chip : chip.id;
          return h("div", { role: "option", ...(id === null ? {} : { "data-hovercard-id": id }) }, h("span", {}, chipName(chip)));
        }),
        h("input", { "aria-label": label, role: "combobox", value: c.typed[name] ?? "" }),
      );
      d.collapsed = true;
      return d;
    };
    const all = [...c.to, ...c.cc, ...c.bcc];
    let row = all.slice(0, 2).map((x) => `${chipName(x)} (${chipAddress(x)})`).join(", ");
    if (all.length > 2) row += `${all.length - 2} more`;
    if (c.bcc.length) row += ` (${c.bcc.length} Bcc)`;
    return h(
      "div",
      { class: "compose" },
      c.draft ? h("input", { type: "hidden", name: "draft", value: c.draft }) : null,
      h("div", {}, row),
      box("to", "To recipients"),
      box("cc", "Cc recipients"),
      box("bcc", "Bcc recipients"),
      h("input", { name: "subjectbox", "aria-label": "Subject", value: c.subject }),
      h("div", { role: "textbox", "aria-label": "Message Body", contenteditable: "true" }, c.body),
      h("div", {}, ...c.buttons.map((b, i) => this.button(b, i))),
    );
  }
  draw() {
    this.accountButton.setAttribute("aria-label", `Google Account: Jake E (${this.c.account})`);
    const loading = Date.now() - this.born < this.c.loadingMs;
    const kids: El[] = [];
    if (this.sent) kids.push(h("div", { role: "alert", "aria-live": "assertive" }, h("span", {}, "Message sent"), " ", h("span", { role: "link" }, "Undo")), h("div", {}, "Primary"));
    else if (loading) kids.push(h("div", {}, "Loading\u2026"));
    else {
      kids.push(h("div", {}, "Draft saved"));
      for (let i = 0; i < this.c.composes; i++) kids.push(this.compose());
    }
    this.main.childNodes = [];
    this.main.append(...kids);
  }
  get url() { return this.sent ? "https://mail.google.com/mail/u/0/#inbox" : this.c.url; }
  get title() { return this.sent ? `Inbox - ${this.c.account} - Gmail` : `Compose Mail - ${this.c.account} - Gmail`; }
}

export class FakeGmail {
  /** every command the app sent the extension */
  calls: { cmd: string; args: Record<string, unknown> }[] = [];
  private tabs = new Map<number, Tab>();
  private nextId = TAB;
  private sendCount = 0;
  private bg: vm.Context;
  /** runs after each gmail_compose answer (the student editing between two reads) */
  onRead: ((n: number) => void) | null = null;
  private reads = 0;
  gone: boolean;
  constructor(private over: Partial<Compose> = {}) {
    this.gone = !!over.gone;
    this.bg = this.loadBackground();
  }
  /** Clicks that landed on a real Send button, in any tab. */
  get sendClicks() { return this.sendCount; }
  /** the tabs whose Send was clicked */
  sentFrom: number[] = [];
  /** the addresses new_tab opened */
  urls() { return this.calls.filter((x) => x.cmd === "new_tab").map((x) => String(x.args.url)); }
  commands() { return this.calls.map((x) => x.cmd); }
  tab(id = TAB): Tab {
    if (!this.tabs.has(id)) {
      if (id !== this.nextId || id !== TAB) throw new Error(`No tab with id: ${id}.`);
      this.open(`https://mail.google.com/mail/u/0/?fs=1&to=${encodeURIComponent(ME)}&su=zebra%20budget&body=test&tf=cm`);
    }
    return this.tabs.get(id)!;
  }
  /** The student changing the draft in Gmail. */
  edit(f: (c: Compose) => void, id = TAB) {
    const t = this.tab(id);
    f(t.c);
    t.draw();
  }
  private open(url: string): Tab {
    const u = new URL(url);
    const list = (k: string) => (u.searchParams.get(k) ?? "").split(/[,;]\s*/).filter(Boolean);
    const full = url.replace("/mail/?view=cm&fs=1", "/mail/u/0/?fs=1") + (url.includes("tf=cm") ? "" : "&tf=cm");
    const c: Compose = {
      to: list("to"), cc: list("cc"), bcc: list("bcc"), typed: {},
      subject: u.searchParams.get("su") ?? "", body: u.searchParams.get("body") ?? "",
      draft: this.nextId === TAB ? DRAFT_ID : `${DRAFT_ID}-${this.nextId}`,
      buttons: [...BUTTONS], url: full, account: ME, composes: 1, after: "sent", loadingMs: 0, gone: false, oldExtension: false,
      ...structuredClone(this.over),
    };
    const id = this.nextId++;
    const t: Tab = new Tab(id, c, () => {
      this.sendCount++;
      this.sentFrom.push(id);
      t.sentAt = Date.now();
      if (t.c.after === "sent") (t.sent = true), t.draw();
      if (t.c.after === "slow_sent") setTimeout(() => ((t.sent = true), t.draw()), 4000);
    });
    this.tabs.set(id, t);
    return t;
  }
  private info(t: Tab) {
    return { id: t.id, windowId: 1, title: t.title, url: t.url, active: true, status: "complete" };
  }
  private live(id: number): Tab {
    const t = this.tabs.get(id) ?? this.tab(id);
    if (this.gone || (t.sentAt && t.c.after === "closed")) throw new Error(`No tab with id: ${id}.`);
    return t;
  }
  private page(t: Tab): vm.Context {
    t.draw();
    const u = new URL(t.url);
    const root = t.doc;
    const document = {
      documentElement: Object.assign(root, { scrollHeight: 800 }),
      body: root.children[0],
      title: t.title,
      activeElement: null,
      querySelector: (s: string) => (root.matches(s) ? root : root.querySelector(s)),
      querySelectorAll: (s: string) => root.querySelectorAll(s),
      getElementById: (id: string) => root.all().find((e) => e.id === id) ?? null,
      getElementsByName: (n: string) => root.all().filter((e) => e.getAttribute("name") === n),
      getElementsByTagName: (n: string) => root.querySelectorAll(n),
    };
    const window = { innerWidth: 1200, innerHeight: 800, screenX: 0, screenY: 0, outerHeight: 880, devicePixelRatio: 2, scrollY: 0 };
    class Ev {
      constructor(public type: string, init: object = {}) {
        Object.assign(this, init);
      }
    }
    return vm.createContext({
      document, window, ...window, URL,
      location: { href: t.url, protocol: u.protocol, hostname: u.hostname, host: u.host, origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash },
      getComputedStyle: (e: El) => ({ display: e.getClientRects().length ? "block" : "none", visibility: "visible", opacity: "1" }),
      CSS: { escape: (s: string) => String(s).replace(/["\\#.:\[\]]/g, "\\$&") },
      PointerEvent: Ev, MouseEvent: Ev, Event: Ev, InputEvent: Ev, KeyboardEvent: Ev,
    });
  }
  private loadBackground(): vm.Context {
    const ev = { addListener: () => {}, removeListener: () => {} };
    const chrome = {
      runtime: { sendNativeMessage: () => {}, onStartup: ev, onInstalled: ev, getURL: (p: string) => p, getManifest: () => ({ version: "9.9.9" }), lastError: null },
      alarms: { create: () => {}, onAlarm: ev },
      windows: { onCreated: ev, onFocusChanged: ev, update: async () => ({}) },
      action: { setBadgeText: () => {}, setTitle: () => {}, setBadgeBackgroundColor: () => {} },
      tabs: {
        onActivated: ev,
        onUpdated: ev,
        query: async () => (this.gone ? [] : [...this.tabs.values()].map((t) => this.info(t))),
        get: async (id: number) => this.info(this.live(id)),
        update: async (id: number) => this.info(this.live(id)),
        create: async ({ url }: { url: string }) => this.info(this.open(url)),
        goBack: async () => {},
      },
      scripting: {
        executeScript: async ({ target, func, args = [] }: { target: { tabId: number }; func: (...a: unknown[]) => unknown; args?: unknown[] }) => {
          const ctx = this.page(this.live(target.tabId));
          const out = vm.runInContext(`(${func.toString()}).apply(null, ${JSON.stringify(args)})`, ctx);
          const v = await out;
          return [{ result: v === undefined ? undefined : JSON.parse(JSON.stringify(v)) }];
        },
      },
    };
    const ctx = vm.createContext({
      chrome,
      WebSocket: class {},
      fetch: async () => ({ json: async () => ({}) }),
      URL,
      setTimeout: (f: () => void, ms?: number) => setTimeout(f, ms),
      clearTimeout: (t: unknown) => clearTimeout(t as NodeJS.Timeout),
      setInterval: () => 0,
      clearInterval: () => {},
    });
    (ctx as Record<string, unknown>).self = ctx;
    vm.runInContext(BACKGROUND, ctx, { filename: "extension/background.js" });
    return ctx;
  }
  /** = bridge.call */
  call = async (cmd: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    this.calls.push({ cmd, args: { ...args } });
    await new Promise((r) => setTimeout(r, 20));
    const t = typeof args.tabId === "number" ? this.tabs.get(args.tabId) : undefined;
    if (t?.sentAt && t.c.after === "hang") throw new Error(`Chrome didn't answer (${cmd})`);
    if (cmd === "gmail_compose" && this.over.oldExtension) throw new Error(`Unknown command ${cmd}`);
    const run = (this.bg as unknown as { run: (c: string, a: unknown) => Promise<unknown> }).run;
    const out = await run(cmd, args);
    if (cmd === "click" && t?.c.after === "click_throws") throw new Error("Chrome didn't answer (click)");
    const copy = out === undefined ? undefined : JSON.parse(JSON.stringify(out));
    if (cmd === "gmail_compose") this.onRead?.(++this.reads);
    return copy;
  };
}
