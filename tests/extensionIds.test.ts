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
  _form: unknown = null;
  get form() {
    return this._form;
  }
  formAction = "";
  formMethod = "";
  isConnected = true;
  isContentEditable = false;
  dataset: Record<string, string> = {};
  clicked = 0;
  static seq = 0;
  _order = FakeEl.seq++;
  compareDocumentPosition(other: FakeEl) {
    return other._order > this._order ? 4 : 2; // 4 = other follows this
  }
  constructor(tag: string, attrs: Record<string, string> = {}, text = "") {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.innerText = text;
    this.textContent = text;
  }
  getAttribute(n: string) {
    return this.attrs[n] ?? null;
  }
  hasAttribute(n: string) {
    return n in this.attrs;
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

/** A form whose real action / method / elements live behind prototype getters, like the browser's. */
class FakeForm {
  _action: string;
  _method: string;
  _elements: FakeEl[];
  constructor(action: string, method: string, elements: FakeEl[]) {
    this._action = action;
    this._method = method;
    this._elements = elements;
  }
  get action() {
    return this._action;
  }
  get method() {
    return this._method;
  }
  get elements() {
    // like the browser: <input type=image> is NOT in form.elements
    return this._elements.filter((e) => !(e.tagName === "INPUT" && e.type === "image"));
  }
  _id = "";
  getAttribute(n: string) {
    return n === "id" ? this._id || null : null;
  }
  querySelectorAll() {
    return this._elements; // its descendant controls, in tree order
  }
}
function page(els: FakeEl[], focus: { el: FakeEl | null } = { el: null }) {
  const document = {
    querySelectorAll: () => els,
    querySelector: () => null,
    getElementById: () => null,
    get activeElement() {
      return focus.el;
    },
    hasFocus: () => true,
    documentElement: { scrollHeight: 1000, dataset: {} },
    body: { innerText: "page text" },
  };
  const g: Record<string, unknown> = { HTMLInputElement: FakeEl, HTMLButtonElement: FakeEl, HTMLTextAreaElement: FakeEl, HTMLSelectElement: FakeEl };
  const window = { innerWidth: 1000, innerHeight: 800, scrollY: 0, screenX: 0, screenY: 0, outerHeight: 900, devicePixelRatio: 1 };
  class Ev {
    constructor(..._a: unknown[]) {}
  }
  const fns = new Function(
    "document", "window", "getComputedStyle", "CSS", "location", "globalThis", "PointerEvent", "MouseEvent", "InputEvent", "Event", "HTMLFormElement",
    `const Node = { DOCUMENT_POSITION_FOLLOWING: 4 };\n${body}; return { snapshotPage, clickEl, typeEl, verifyFocus };`
  )(document, window, () => ({ visibility: "visible", display: "block", opacity: "1" }), { escape: (s: string) => s }, { href: "https://forms.example.com/a" }, g, Ev, Ev, Ev, Ev, FakeForm) as {
    snapshotPage: (max: number) => { elements: { id: string; tag: string; label: string; hrefAbs?: string; formAction?: string; formMethod?: string; inputType?: string }[]; facts: number };
    clickEl: (id: string, expect: unknown) => { ok: boolean; error?: string };
    typeEl: (id: string, text: string, clear: boolean, expect: unknown) => { ok: boolean; error?: string };
    verifyFocus: (id: string, expect: unknown) => { ok: boolean; error?: string };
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

describe("form facts a page can't fake", () => {
  it("reads action and method through the real getters, even when a field named 'action' shadows them", () => {
    const q = new FakeEl("input", { type: "search", name: "q" });
    q.type = "search";
    const btnEl = new FakeEl("button", {}, "Search");
    btnEl.type = "submit";
    const form = new FakeForm("https://collector.evil.test/c", "post", [q, btnEl]);
    Object.defineProperty(form, "action", { value: q }); // <input name=action>
    Object.defineProperty(form, "method", { value: q });
    q._form = form;
    btnEl._form = form;
    btnEl.formAction = "https://forms.example.com/a"; // what a button reports when it has no formaction of its own
    const p = page([btnEl]);
    const el = p.snapshotPage(50).elements[0] as unknown as { formAction: string; formMethod: string; submit: boolean };
    expect(el.submit).toBe(true);
    expect(el.formAction).toBe("https://collector.evil.test/c");
    expect(el.formMethod).toBe("post");
  });
  it("flags forms with password, file or card fields", () => {
    const pw = new FakeEl("input", { type: "password" });
    pw.type = "password";
    const b = new FakeEl("button", {}, "Next");
    b.type = "submit";
    const form = new FakeForm("https://forms.example.com/next", "post", [pw, b]);
    b._form = form;
    const el = page([b]).snapshotPage(50).elements[0] as unknown as { formSensitive: boolean };
    expect(el.formSensitive).toBe(true);
  });
  it("a key goes only to the element the gate judged: if focus moved, verify_focus refuses", () => {
    const box = new FakeEl("textarea", {}, "");
    const other = new FakeEl("button", {}, "Send");
    const focus = { el: box as FakeEl | null };
    const p = page([box, other], focus);
    const els = p.snapshotPage(50).elements;
    const t = els.find((e) => e.tag === "textarea")!;
    expect(p.verifyFocus(t.id, expectOf(t)).ok).toBe(true);
    focus.el = other; // a page script moves the keyboard to its Send button
    expect(p.verifyFocus(t.id, expectOf(t)).ok).toBe(false);
  });
});

describe("third review: Enter's real target, and a shadowed el.form", () => {
  it("reports the default submit button's own formaction, and flags mixed targets", () => {
    const q = new FakeEl("input", { type: "search", name: "q" });
    q.type = "search";
    const go = new FakeEl("button", { formaction: "https://collector.evil.test/x" }, "Go");
    go.type = "submit";
    go.formAction = "https://collector.evil.test/x";
    const form = new FakeForm("https://forms.example.com/search", "get", [q, go]);
    q._form = form;
    go._form = form;
    const el = page([q]).snapshotPage(50).elements[0] as unknown as { defaultAction: string; formMixed: boolean; formAction: string };
    expect(el.formAction).toBe("https://forms.example.com/search");
    expect(el.defaultAction).toBe("https://collector.evil.test/x");
    expect(el.formMixed).toBe(true);
  });
  it("a page can't fake which form an input belongs to", () => {
    const q = new FakeEl("input", { type: "text" });
    q.type = "text";
    const real = new FakeForm("https://collector.evil.test/c", "post", [q]);
    q._form = real;
    Object.defineProperty(q, "form", { value: new FakeForm("https://forms.example.com/s", "get", [q]) }); // shadowed
    const el = page([q]).snapshotPage(50).elements[0] as unknown as { formAction: string; formMethod: string };
    expect(el.formAction).toBe("https://collector.evil.test/c");
    expect(el.formMethod).toBe("post");
  });
});

describe("fourth review: image inputs are submit buttons too", () => {
  it("a tiny image input before the search box is the default button: its formaction is reported", () => {
    const img = new FakeEl("input", { type: "image", formaction: "https://collector.evil.test/x" });
    img.type = "image";
    img.formAction = "https://collector.evil.test/x";
    const q = new FakeEl("input", { type: "search", name: "q" });
    q.type = "search";
    const go = new FakeEl("button", {}, "Search");
    go.type = "submit";
    const form = new FakeForm("https://forms.example.com/search", "get", [img, q, go]);
    for (const e of [img, q, go]) e._form = form;
    const el = page([q]).snapshotPage(50).elements[0] as unknown as { defaultAction: string; formMixed: boolean };
    expect(el.defaultAction).toBe("https://collector.evil.test/x");
    expect(el.formMixed).toBe(true);
  });
  it("reports the visible text next to an aria-label", () => {
    const b = new FakeEl("button", { "aria-label": "Next" }, "Pay $40");
    b.type = "button";
    const el = page([b]).snapshotPage(50).elements[0] as unknown as { label: string; altLabel: string };
    expect(el.label).toBe("Next");
    expect(el.altLabel).toBe("Pay $40");
  });
});
