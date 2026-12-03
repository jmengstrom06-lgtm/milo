// The extension's element ids live only in its own private world, and every click re-checks the element against
// what Milo's gates approved. Runs the shipped page functions against a tiny stand-in page.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
const body = src.slice(src.indexOf("function snapshotPage("));

class FakeEl {
  tagName: string;
  attrs: Record<string, string>;
  innerText: string;
  textContent: string;
  type = "";
  href = "";
  form: unknown = null;
  formAction = "";
  formMethod = "";
  isConnected = true;
  isContentEditable = false;
  dataset: Record<string, string> = {};
  clicked = 0;
  constructor(tag: string, attrs: Record<string, string> = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.innerText = text;
    this.textContent = text;
  }
  getAttribute(n: string) {
    return this.attrs[n] ?? null;
  }
  setAttribute(n: string, v: string) {
    this.attrs[n] = v;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 50, bottom: 20, width: 50, height: 20 };
  }
  closest() {
    return null;
  }
  querySelector() {
    return null;
  }
  scrollIntoView() {}
  focus() {}
  dispatchEvent() {
    return true;
  }
  click() {
    this.clicked++;
  }
}

function page(els: FakeEl[]) {
  const document = {
    querySelectorAll: () => els,
    querySelector: () => null,
    getElementById: () => null,
    activeElement: null,
    documentElement: { scrollHeight: 1000, dataset: {} },
    body: { innerText: "page text" },
  };
  const g: Record<string, unknown> = {};
  const window = { innerWidth: 1000, innerHeight: 800, scrollY: 0, screenX: 0, screenY: 0, outerHeight: 900, devicePixelRatio: 1 };
  class Ev {
    constructor(..._a: unknown[]) {}
  }
  const fns = new Function(
    "document", "window", "getComputedStyle", "CSS", "location", "globalThis", "PointerEvent", "MouseEvent", "InputEvent", "Event",
    `${body}; return { snapshotPage, clickEl, typeEl };`
  )(document, window, () => ({ visibility: "visible", display: "block", opacity: "1" }), { escape: (s: string) => s }, { href: "https://forms.example.com/a" }, g, Ev, Ev, Ev, Ev) as {
    snapshotPage: (max: number) => { elements: { id: string; tag: string; label: string; hrefAbs?: string; formAction?: string; formMethod?: string; inputType?: string }[]; facts: number };
    clickEl: (id: string, expect: unknown) => { ok: boolean; error?: string };
    typeEl: (id: string, text: string, clear: boolean, expect: unknown) => { ok: boolean; error?: string };
  };
  return fns;
}
const expectOf = (e: { tag: string; label: string; hrefAbs?: string; formAction?: string; formMethod?: string; inputType?: string }) => ({
  tag: e.tag, label: e.label, href: e.hrefAbs ?? "", formAction: e.formAction ?? "", formMethod: e.formMethod ?? "", inputType: e.inputType ?? "",
});

describe("extension element ids and click re-checks", () => {
  it("never writes ids into the page's DOM", () => {
    const b = new FakeEl("button", {}, "Next");
    const p = page([b]);
    const snap = p.snapshotPage(50);
    expect(snap.facts).toBe(3);
    expect(Object.keys(b.dataset)).toEqual([]);
    expect(b.attrs["data-milo-id"]).toBeUndefined();
  });
  it("clicks the approved element, and refuses if its label, link or form target changed", () => {
    const link = new FakeEl("a", { href: "/more" }, "Read more");
    link.href = "https://forms.example.com/more";
    const p = page([link]);
    const el = p.snapshotPage(50).elements[0];
    expect(p.clickEl(el.id, expectOf(el)).ok).toBe(true);
    link.href = "https://evil.test/steal";
    expect(p.clickEl(el.id, expectOf(el))).toMatchObject({ ok: false });
    expect(link.clicked).toBe(1);
  });
  it("refuses a click with no expected facts, an unknown id, or a page-forged id", () => {
    const b = new FakeEl("button", { "data-milo-id": "1" }, "Send");
    const p = page([b]);
    const el = p.snapshotPage(50).elements[0];
    expect(p.clickEl(el.id, null).ok).toBe(false);
    expect(p.clickEl("999", expectOf(el)).ok).toBe(false);
    expect(b.clicked).toBe(0);
  });
  it("never types into a password box, even when asked by id", () => {
    const pw = new FakeEl("input", { type: "password" }, "");
    pw.type = "password";
    const p = page([pw]);
    const el = p.snapshotPage(50).elements[0];
    expect(p.typeEl(el.id, "hunter2", true, expectOf(el)).ok).toBe(false);
  });
});
