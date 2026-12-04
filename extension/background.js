// Milo's Chrome extension. Connects to the Milo app on this Mac (127.0.0.1 only, with a secret
// that changes every launch) and lets Milo read pages and click / type by element instead of
// guessing from screenshots.

let ws = null;
let connecting = false;

function askMilo() {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendNativeMessage("app.milo.bridge", { hello: 1 }, (res) => {
        if (chrome.runtime.lastError || !res?.port || !res?.token) reject(new Error(chrome.runtime.lastError?.message || "Milo isn't running"));
        else resolve(res);
      });
    } catch (e) {
      reject(e);
    }
  });
}

async function connect() {
  if (connecting || (ws && ws.readyState <= 1)) return;
  connecting = true;
  try {
    // Where's Milo? Ask the Milo app through Chrome's native messaging (the Chrome Web Store version),
    // or read the file Milo writes into this folder (the copy you load by hand while building).
    const cfg = await askMilo().catch(() => fetch(chrome.runtime.getURL("config.json"), { cache: "no-store" }).then((r) => r.json()));
    if (!cfg?.port || !cfg?.token) throw new Error("no config yet");
    const sock = new WebSocket(`ws://127.0.0.1:${cfg.port}/?token=${encodeURIComponent(cfg.token)}`);
    sock.onopen = () => {
      if (ws && ws !== sock && ws.readyState === 1) ws.close(); // keep one connection, the newest
      ws = sock;
      // Talking every 20 s keeps Chrome from putting this worker to sleep (which drops the connection).
      clearInterval(self.miloBeat);
      self.miloBeat = setInterval(() => sock.readyState === 1 && sock.send(JSON.stringify({ beat: Date.now() })), 20000);
      chrome.action.setBadgeText({ text: "" });
      chrome.action.setTitle({ title: "Milo: connected" });
    };
    sock.onmessage = async (msg) => {
      let req;
      try {
        req = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (req.cmd === "ping") return sock.send(JSON.stringify({ id: req.id, ok: true, data: "pong" }));
      try {
        const data = await run(req.cmd, req.args || {});
        sock.send(JSON.stringify({ id: req.id, ok: true, data }));
      } catch (e) {
        sock.send(JSON.stringify({ id: req.id, ok: false, error: String(e?.message || e) }));
      }
    };
    sock.onclose = () => {
      // an extra connection Milo closed (two opened at once) isn't "off": only the live one counts
      if (ws && ws !== sock && ws.readyState === 1) return;
      if (ws === sock) ws = null;
      chrome.action.setBadgeText({ text: "off" });
      chrome.action.setBadgeBackgroundColor({ color: "#6b7280" });
      chrome.action.setTitle({ title: "Milo: not running" });
      setTimeout(connect, 1500);
    };
  } catch {
    setTimeout(connect, 2000);
  } finally {
    connecting = false;
  }
}

chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
chrome.alarms.create("milo-keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(connect);
// Any Chrome activity wakes this worker; reconnect right then instead of waiting for the next alarm.
chrome.windows.onCreated.addListener(connect);
chrome.windows.onFocusChanged.addListener(connect);
chrome.tabs.onActivated.addListener(connect);
chrome.tabs.onUpdated.addListener((_id, info) => info.status === "loading" && connect());
connect();

// ---------------------------------------------------------------------------------------------

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

async function tabFor(args) {
  if (args.tabId) return chrome.tabs.get(args.tabId);
  const t = await activeTab();
  if (!t) throw new Error("No Chrome tab is open");
  return t;
}

async function exec(tabId, func, args = []) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res?.result;
}

function waitForLoad(tabId, ms = 8000) {
  return new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      chrome.tabs.onUpdated.removeListener(on);
      setTimeout(resolve, 350); // let scripts draw the page
    }
    function on(id, info) {
      if (id === tabId && info.status === "complete") done();
    }
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(tabId).then((tab) => tab.status === "complete" && done()).catch(done);
  });
}

// Only D2L Brightspace's own hosts (the school's *.brightspace.com, or D2L's own domains), over https,
// on a /d2l/ or course-file /content/ path. Anything else is refused, even if Milo's app asks for it.
const D2L_HOSTS = [".brightspace.com", ".d2l.com", ".desire2learn.com"];
function d2lHostOk(host) {
  host = String(host || "").toLowerCase();
  return D2L_HOSTS.some((d) => host.endsWith(d) && host.length > d.length);
}
function d2lUrlOk(href) {
  let u;
  try {
    u = new URL(String(href || ""));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  if (!d2lHostOk(u.hostname)) return null;
  if (!/^\/(d2l|content)\//.test(u.pathname)) return null;
  return u;
}

async function run(cmd, args) {
  switch (cmd) {
    case "status":
      return { version: chrome.runtime.getManifest().version, d2l: true };
    case "d2l_fetch": {
      // Read the student's D2L with the sign-in they already have in Chrome. Only D2L's own addresses
      // (https, a /d2l/ or course-file /content/ path), only reading (GET). Never anything else, never sending anything.
      const u = d2lUrlOk(args.url);
      if (!u) throw new Error("Only D2L pages");
      const r = await fetch(u.href, { method: "GET", credentials: "include", headers: { Accept: args.binary || args.text ? "*/*" : "application/json" }, redirect: "follow" });
      const type = r.headers.get("content-type") || "";
      // sent somewhere else (usually the school's sign-in page): report where, never pass that page back
      if (!d2lHostOk(new URL(r.url).hostname)) return { s: 401, t: "", b: null, url: r.url };
      if (!args.binary) return { s: r.status, t: type, b: (await r.text()).slice(0, 4e6), url: r.url };
      if (!r.ok) return { s: r.status, t: type, b: null, url: r.url };
      const buf = new Uint8Array(await r.arrayBuffer());
      if (buf.length > (args.maxBytes || 12e6)) return { s: 413, t: type, b: null, url: r.url };
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return { s: r.status, t: type, b: btoa(bin), url: r.url };
    }
    case "tabs": {
      const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
      return tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active }));
    }
    case "active": {
      const t = await activeTab();
      return t ? { id: t.id, title: t.title, url: t.url, windowId: t.windowId } : null;
    }
    case "snapshot": {
      const tab = await tabFor(args);
      if (!/^https?:|^file:/.test(tab.url || "")) return { url: tab.url, title: tab.title, restricted: true, elements: [], text: "" };
      const snap = await exec(tab.id, snapshotPage, [args.max || 220]);
      return { tabId: tab.id, ...snap };
    }
    case "click": {
      const tab = await tabFor(args);
      const r = await exec(tab.id, clickEl, [String(args.id), args.expect || null]);
      if (!r?.ok) throw new Error(r?.error || "click failed");
      if (r.navigates) await waitForLoad(tab.id, 6000);
      else await new Promise((res) => setTimeout(res, 350));
      return r;
    }
    case "type": {
      const tab = await tabFor(args);
      const r = await exec(tab.id, typeEl, [String(args.id), String(args.text ?? ""), !!args.clear, args.expect || null]);
      if (!r?.ok) throw new Error(r?.error || "type failed");
      return r;
    }
    case "focus": {
      const tab = await tabFor(args);
      return exec(tab.id, focusEl, [String(args.id), args.expect || null]);
    }
    case "verify_focus": {
      // right before Milo presses a key: is the element that has the keyboard still the one his checks approved?
      const tab = await tabFor(args);
      const r = await exec(tab.id, verifyFocus, [String(args.id), args.expect || null]);
      if (!r?.ok) throw new Error(r?.error || "focus changed");
      return r;
    }
    case "navigate": {
      if (!/^https?:\/\//i.test(String(args.url || ""))) throw new Error("Only web addresses");
      const tab = await tabFor(args);
      await chrome.tabs.update(tab.id, { url: args.url, active: true });
      await waitForLoad(tab.id);
      return { ok: true };
    }
    case "new_tab": {
      if (args.url && !/^https?:\/\//i.test(String(args.url))) throw new Error("Only web addresses");
      const tab = await chrome.tabs.create({ url: args.url || "chrome://newtab", active: true });
      if (args.url) await waitForLoad(tab.id);
      return { ok: true, tabId: tab.id };
    }
    case "switch_tab": {
      const tab = await chrome.tabs.update(args.tabId, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return { ok: true };
    }
    case "back": {
      const tab = await tabFor(args);
      await chrome.tabs.goBack(tab.id);
      await waitForLoad(tab.id, 5000);
      return { ok: true };
    }
    case "scroll": {
      const tab = await tabFor(args);
      return exec(tab.id, (dir) => {
        const h = window.innerHeight * 0.8;
        window.scrollBy({ top: dir === "up" ? -h : dir === "top" ? -1e9 : dir === "bottom" ? 1e9 : h, behavior: "instant" });
        return { ok: true, y: Math.round(window.scrollY) };
      }, [args.direction || "down"]);
    }
    case "focus_window": {
      const tab = await tabFor(args);
      await chrome.windows.update(tab.windowId, { focused: true });
      return { ok: true };
    }
    default:
      throw new Error(`Unknown command ${cmd}`);
  }
}

// ---------- functions below run INSIDE the web page, in this extension's own isolated world ---------------------
// Milo's element ids live only in this extension's private world (a WeakMap), never in the page's DOM, so a page
// can't move or copy an id onto another element. Every click, focus and type checks the element is still exactly
// what Milo's safety checks approved (tag, label, link, form target and method) and refuses if it changed.

function snapshotPage(max) {
  const M = (globalThis.__milo = globalThis.__milo || { ids: new WeakMap(), els: new Map(), next: 1 });
  const t = (x) => (x || "").replace(/\s+/g, " ").trim();
  M.labelOf = (el) => {
    let l = t(el.getAttribute("aria-label")) || t(el.getAttribute("title"));
    if (!l && el.id) {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) l = t(lab.innerText);
    }
    if (!l && el.getAttribute("aria-labelledby")) {
      l = el.getAttribute("aria-labelledby").split(/\s+/).map((id) => t(document.getElementById(id)?.innerText)).join(" ");
    }
    if (!l) l = t(el.innerText || el.textContent);
    if (!l) l = t(el.getAttribute("placeholder")) || t(el.getAttribute("alt")) || t(el.getAttribute("name"));
    if (!l && el.isContentEditable)
      l = t(el.getAttribute("aria-placeholder")) || t(el.getAttribute("data-placeholder")) ||
        t(el.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")) || (el.id ? `text box #${el.id}` : "text box");
    if (!l) {
      const img = el.querySelector("img[alt], svg[aria-label]");
      if (img) l = t(img.getAttribute("alt") || img.getAttribute("aria-label"));
    }
    return l.slice(0, 90);
  };
  // the facts Milo's safety checks use: from the element's real properties, never its labels or ARIA
  // A form's own properties can be overwritten by its fields (<input name=action> makes form.action that input),
  // so read them through the browser's own getters, which a page can't shadow.
  const get = (proto, name, obj) => {
    try {
      return Object.getOwnPropertyDescriptor(proto, name).get.call(obj);
    } catch {
      return undefined;
    }
  };
  M.facts = (el) => {
    const tag = el.tagName.toLowerCase();
    const inputType = tag === "input" ? String(el.type || "").toLowerCase() : "";
    // el.form can be shadowed by the page too: read it through the element type's own getter
    const proto = { input: globalThis.HTMLInputElement, button: globalThis.HTMLButtonElement, textarea: globalThis.HTMLTextAreaElement, select: globalThis.HTMLSelectElement }[tag];
    const form = proto ? get(proto.prototype, "form", el) || null : null;
    const btype = tag === "button" ? String(el.type || "submit").toLowerCase() : inputType;
    const submit = !!form && ((tag === "button" && btype === "submit") || (tag === "input" && (inputType === "submit" || inputType === "image")));
    const f = {
      tag, inputType, name: String(el.getAttribute("name") || "").slice(0, 60), label: M.labelOf(el),
      // what the student actually sees on it (its text or value), next to the label (which may come from aria-label)
      altLabel: t(el.innerText || el.textContent || (tag === "input" && /^(submit|button|reset)$/.test(inputType) ? el.value : "")).slice(0, 90), href: tag === "a" ? String(el.href || "").slice(0, 4096) : "",
      submit, formAction: "", formMethod: "", formSearch: false, formSensitive: false,
    };
    if (form && form instanceof HTMLFormElement) {
      // a button's own formaction / formmethod win, but only if it really has them
      const own = submit && el.hasAttribute("formaction");
      const ownM = submit && el.hasAttribute("formmethod");
      const action = own ? el.formAction : get(HTMLFormElement.prototype, "action", form);
      const method = ownM ? el.formMethod : get(HTMLFormElement.prototype, "method", form);
      f.formAction = typeof action === "string" ? action.slice(0, 4096) : "unreadable:";
      f.formMethod = typeof method === "string" ? method.toLowerCase() : "unknown";
      const fields = [...(get(HTMLFormElement.prototype, "elements", form) || [])];
      f.formSearch = fields.some((x) => x.tagName === "INPUT" && String(x.type).toLowerCase() === "search");
      // what Enter in a text box really presses: the form's first submit button, with its own formaction/formmethod
      // built from the form's real controls in page order (form.elements leaves out <input type=image>, which is
      // still a submit button), including controls elsewhere that join it with form="id"
      const fid = form.getAttribute("id");
      const cand = [...form.querySelectorAll("button, input")];
      if (fid) cand.push(...document.querySelectorAll(`button[form="${CSS.escape(fid)}"], input[form="${CSS.escape(fid)}"]`));
      const ownerOf = (x) => {
        const pr = x.tagName === "BUTTON" ? globalThis.HTMLButtonElement : globalThis.HTMLInputElement;
        return pr ? get(pr.prototype, "form", x) : null;
      };
      const subs = [...new Set(cand)]
        .filter((x) => ownerOf(x) === form) // not a nested or different form's
        .filter((x) => (x.tagName === "BUTTON" && String(x.type || "submit").toLowerCase() === "submit") || (x.tagName === "INPUT" && /^(submit|image)$/.test(String(x.type).toLowerCase())))
        .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      const d = subs[0];
      if (d) {
        f.defaultAction = d.hasAttribute("formaction") ? String(d.formAction).slice(0, 4096) : f.formAction;
        f.defaultMethod = d.hasAttribute("formmethod") ? String(d.formMethod).toLowerCase() : f.formMethod;
      }
      f.formMixed = subs.some((x) => (x.hasAttribute("formaction") && String(x.formAction) !== f.formAction) || (x.hasAttribute("formmethod") && String(x.formMethod).toLowerCase() !== f.formMethod));
      f.formSensitive = fields.some((x) => {
        const ty = String(x.type || "").toLowerCase();
        const id = `${x.getAttribute("name") || ""} ${x.id || ""} ${x.getAttribute("autocomplete") || ""}`.toLowerCase();
        return ty === "password" || ty === "file" || /\bcc-|card|cvv|cvc|ccnum|iban|routing/.test(id);
      });
    }
    return f;
  };
  M.idOf = (el) => {
    let id = M.ids.get(el);
    if (!id) {
      id = String(M.next++);
      M.ids.set(el, id);
      M.els.set(id, new WeakRef(el));
    }
    return id;
  };
  M.get = (id) => {
    const el = M.els.get(String(id))?.deref() || null;
    return el && el.isConnected ? el : null;
  };
  M.matches = (el, exp) => {
    if (!exp) return false;
    const f = M.facts(el);
    return M.ids.get(el) !== undefined && f.tag === exp.tag && f.label === exp.label && f.href === (exp.href || "") && f.formAction === (exp.formAction || "") &&
      f.formMethod === (exp.formMethod || "") && f.inputType === (exp.inputType || "") &&
      (f.altLabel && f.altLabel !== f.label ? f.altLabel : "") === (exp.altLabel || "");
  };
  const SEL =
    'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=radio], [role=switch], [role=textbox], [role=combobox], [role=searchbox], [contenteditable=""], [contenteditable="true"], [onclick]';
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const visible = (el, r) => {
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const out = [];
  for (const el of document.querySelectorAll(SEL)) {
    const r = el.getBoundingClientRect();
    if (!visible(el, r)) continue;
    if (el.closest("[aria-hidden=true]")) continue;
    const f = M.facts(el);
    const tag = f.tag;
    const inView = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    const item = {
      id: M.idOf(el),
      tag,
      role: el.getAttribute("role") || undefined,
      type: el.getAttribute("type") || undefined,
      label: f.label,
      inView,
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      inputType: f.inputType || undefined,
      name: f.name || undefined,
      altLabel: f.altLabel && f.altLabel !== f.label ? f.altLabel : undefined,
    };
    if (tag === "input" || tag === "textarea" || tag === "select") {
      item.value = String(el.value ?? "").slice(0, 120);
      item.placeholder = el.getAttribute("placeholder") || undefined;
      if (el.type === "checkbox" || el.type === "radio") item.checked = el.checked;
    }
    if (el.isContentEditable) {
      item.editable = true;
      item.value = (el.innerText || "").slice(0, 120);
    }
    if (tag === "a") {
      item.href = (el.getAttribute("href") || "").slice(0, 120);
      item.hrefAbs = f.href; // where it really goes (Milo checks this before clicking)
    }
    if (f.submit) item.submit = true;
    if (f.formMethod) {
      item.formAction = f.formAction;
      item.formMethod = f.formMethod;
      item.formSearch = f.formSearch;
      item.formSensitive = f.formSensitive;
      if (f.defaultAction) item.defaultAction = f.defaultAction;
      if (f.defaultMethod) item.defaultMethod = f.defaultMethod;
      if (f.formMixed) item.formMixed = true;
    }
    if (el.disabled || el.getAttribute("aria-disabled") === "true") item.disabled = true;
    out.push(item);
  }
  // Prefer what's on screen; keep the list a reasonable size.
  out.sort((a, b) => Number(b.inView) - Number(a.inView) || a.rect.y - b.rect.y);
  const elements = out.slice(0, max);
  const main = document.querySelector("main, [role=main], article") || document.body;
  const text = (main.innerText || "").replace(/\n{3,}/g, "\n\n").slice(0, 7000);
  const canvasHeavy = !!document.querySelector(".kix-appview-editor, .docs-texteventtarget-iframe, canvas.kix-canvas-tile-content") ||
    (document.querySelectorAll("canvas").length > 0 && out.length < 8);
  const act = document.activeElement;
  return {
    url: location.href,
    title: document.title,
    elements,
    total: out.length,
    text,
    canvasHeavy,
    facts: 3,
    focused: (act && M.ids.get(act)) || null,
    scroll: { y: Math.round(window.scrollY), max: Math.round(document.documentElement.scrollHeight - vh) },
    // Where the page sits on screen (so Milo can hop next to what he's about to click).
    frame: { screenX: window.screenX, screenY: window.screenY, top: window.outerHeight - window.innerHeight, zoom: window.devicePixelRatio || 1 },
  };
}

/** The element Milo approved, if it's still exactly that element. */
function miloEl(id, expect) {
  const M = globalThis.__milo;
  if (!M) return { error: "The page changed. Look again." };
  const el = M.get(id);
  if (!el) return { error: "That element isn't on the page anymore" };
  if (!M.matches(el, expect)) return { error: "That element changed since Milo checked it, so he didn't touch it" };
  return { el };
}

function clickEl(id, expect) {
  const got = miloEl(id, expect);
  if (!got.el) return { ok: false, error: got.error };
  const el = got.el;
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const a = el.closest("a[href]");
  const navigates = !!a && !a.target && !/^#|^javascript:/i.test(a.getAttribute("href") || "");
  const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  el.dispatchEvent(new PointerEvent("pointerdown", opts));
  el.dispatchEvent(new MouseEvent("mousedown", opts));
  el.focus?.();
  el.dispatchEvent(new PointerEvent("pointerup", opts));
  el.dispatchEvent(new MouseEvent("mouseup", opts));
  el.click();
  return { ok: true, navigates, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
}

function focusEl(id, expect) {
  const got = miloEl(id, expect);
  if (!got.el) return { ok: false, error: got.error };
  got.el.scrollIntoView({ block: "center", behavior: "instant" });
  got.el.focus?.();
  return { ok: true };
}

function typeEl(id, text, clear, expect) {
  const got = miloEl(id, expect);
  if (!got.el) return { ok: false, error: got.error };
  const el = got.el;
  if (el.tagName === "INPUT" && String(el.type).toLowerCase() === "password") return { ok: false, error: "Milo never types passwords" };
  el.scrollIntoView({ block: "center", behavior: "instant" });
  el.focus();
  const r = el.getBoundingClientRect();
  if (el.isContentEditable) {
    // Rich editors (ChatGPT, Notion, Slack...): insertText goes through their own handlers.
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    if (!clear) range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    const ok = document.execCommand("insertText", false, text);
    if (!ok) el.textContent = (clear ? "" : el.textContent) + text;
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    return { ok: true, value: (el.innerText || "").slice(-120), rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
  }
  if (el.tagName === "SELECT") {
    const opt = [...el.options].find((o) => o.text.trim().toLowerCase() === text.trim().toLowerCase() || o.value === text);
    if (!opt) return { ok: false, error: `No option "${text}"` };
    el.value = opt.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, value: opt.text };
  }
  // Inputs/textareas: use the native setter so React/Vue/etc. notice the change.
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  const value = clear ? text : (el.value || "") + text;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, value: String(el.value).slice(-120), rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
}

function verifyFocus(id, expect) {
  const got = miloEl(id, expect);
  if (!got.el) return { ok: false, error: got.error };
  if (document.activeElement !== got.el || !document.hasFocus()) return { ok: false, error: "The keyboard moved to something else, so Milo didn't press the key" };
  return { ok: true };
}
