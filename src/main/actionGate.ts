/** Pure (no Electron): safe to unit test.
 *
 * The gates every computer action passes before Milo's hands move. Each rule decides from the ACTION itself and
 * from facts read on this Mac (the app's bundle id, the real element from the page or the accessibility tree, the
 * URL's host), never from words the AI wrote: page text can steer the AI, so the AI's own words can't approve
 * anything. When a fact is missing, the gate fails closed (it asks, or it refuses).
 */
import { needsYes, TURN_IN_LINE } from "./commit";

export type HoldKind = "open_app" | "type" | "key" | "click" | "commit" | "navigate";
export type Gate =
  | { verdict: "allow" }
  | { verdict: "confirm"; kind: HoldKind; key: string; card: string }
  | { verdict: "deny"; say: string };

const ALLOW: Gate = { verdict: "allow" };
const confirm = (kind: HoldKind, key: string, card: string): Gate => ({ verdict: "confirm", kind, key, card });
const deny = (say: string): Gate => ({ verdict: "deny", say });
const squash = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
const show = (s: string, n = 40) => {
  const t = squash(s).replace(/["<>]/g, "");
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// ---------- apps ------------------------------------------------------------------------------------------
/** Apps Milo never opens, types into or clicks in: anything that runs commands, changes the Mac's settings, or
 *  holds passwords. Matched by bundle id (read on this Mac), with names as a backup. */
const DENIED_BUNDLES = new Set(
  [
    "com.apple.Terminal", "com.googlecode.iterm2", "com.apple.ScriptEditor2", "com.apple.ScriptEditor", "com.apple.Automator",
    "com.apple.AutomatorRunner", "com.apple.shortcuts", "com.apple.systempreferences", "com.apple.Settings", "com.apple.keychainaccess",
    "com.apple.ActivityMonitor", "com.apple.Console", "com.apple.DiskUtility", "com.apple.installer", "com.apple.MigrateAssistant",
    "com.apple.Passwords", "com.apple.dt.Xcode", "com.apple.DirectoryUtility", "com.apple.BootCampAssistant", "com.apple.ScreenSharing",
    "com.apple.RemoteDesktop", "com.apple.FileVault", "com.apple.SecurityAgent", "com.apple.TextInputMenuAgent",
    "com.microsoft.VSCode", "com.microsoft.VSCodeInsiders", "com.todesktop.230313mzl4w4u92", "com.exafunction.windsurf",
    "dev.warp.Warp-Stable", "dev.warp.Warp", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.github.wez.wezterm",
    "co.zeit.hyper", "com.mitchellh.ghostty", "dev.zed.Zed", "com.sublimetext.4", "com.jetbrains.intellij", "com.jetbrains.pycharm",
    "com.panic.Prompt3", "com.termius-dmg.mac", "com.1password.1password", "com.agilebits.onepassword7", "com.agilebits.onepassword-osx",
    "com.bitwarden.desktop", "com.lastpass.LastPass", "com.dashlane.dashlanephonefinal", "com.dashlane.Dashlane", "org.keepassxc.keepassxc",
    "com.keepersecurity.passwordmanager", "com.nordpass.macos.NordPass", "com.proton.pass", "in.sinew.Enpass-Desktop", "com.apple.TextEdit.scripting",
  ].map((b) => b.toLowerCase())
);
const DENIED_BUNDLE_PREFIXES = ["com.1password.", "com.agilebits.", "com.bitwarden.", "com.lastpass.", "com.dashlane.", "org.keepassxc.", "com.googlecode.iterm", "dev.warp.", "com.jetbrains."];
const DENIED_NAME =
  /\b(terminal|iterm2?|warp|kitty|alacritty|wezterm|hyper|ghostty|script ?editor|automator|shortcuts|system (settings|preferences)|keychain( access)?|activity monitor|console|disk utility|installer|migration assistant|passwords?|1password|bitwarden|lastpass|dashlane|keepass(xc)?|keeper|nordpass|proton pass|enpass|xcode|visual studio code|vs ?code|cursor|windsurf|zed|sublime|intellij|pycharm|termius|bash|zsh|fish|sh|shell|osascript|python3?|node|ssh|sudo|remote desktop|screen sharing)\b/i;

/** Is this app off limits? Unknown (no bundle id and no name) counts as off limits: fail closed. */
export function appDenied(name: string | null | undefined, bundle: string | null | undefined): boolean {
  const b = String(bundle ?? "").trim().toLowerCase();
  const n = squash(name).toLowerCase().replace(/\.app$/, "");
  if (!b && !n) return true;
  if (b && (DENIED_BUNDLES.has(b) || DENIED_BUNDLE_PREFIXES.some((p) => b.startsWith(p)))) return true;
  return !!n && DENIED_NAME.test(n);
}
export const DENIED_APP_LINE = (name: string) =>
  `I don't use ${show(name, 30) || "that app"} for you: it can run commands or change your Mac's settings. You can open it yourself if you need it.`;

/** Apps where typing a line for the student is everyday work (browsers, documents, notes). Typing anywhere else, or
 *  typing a line break (that can send or run things), waits for the student's yes. */
const TYPE_OK_BUNDLES = new Set(
  [
    "com.google.Chrome", "com.google.Chrome.beta", "com.apple.Safari", "company.thebrowser.Browser", "org.mozilla.firefox", "com.microsoft.edgemac",
    "com.brave.Browser", "com.operasoftware.Opera", "com.apple.Notes", "com.apple.TextEdit", "com.microsoft.Word", "com.microsoft.Excel",
    "com.microsoft.Powerpoint", "com.microsoft.onenote.mac", "com.apple.iWork.Pages", "com.apple.iWork.Numbers", "com.apple.iWork.Keynote",
    "com.apple.Preview", "notion.id", "md.obsidian", "com.goodnotesapp.x", "com.openai.chat", "com.anthropic.claudefordesktop",
  ].map((b) => b.toLowerCase())
);
const BROWSER_BUNDLES = new Set(["com.google.chrome", "com.google.chrome.beta", "com.apple.safari", "company.thebrowser.browser", "org.mozilla.firefox", "com.microsoft.edgemac", "com.brave.browser", "com.operasoftware.opera"]);
export const isBrowserBundle = (bundle: string | null | undefined) => BROWSER_BUNDLES.has(String(bundle ?? "").toLowerCase());

/** Did the student's own words name this app? ("open notes" names Notes.) */
export function studentNamesApp(studentText: string, appName: string): boolean {
  const s = ` ${squash(studentText).toLowerCase().replace(/[^a-z0-9 ]+/g, " ")} `;
  const words = squash(appName).toLowerCase().replace(/\.app$|\.us$/g, "").replace(/^(google|microsoft|apple|adobe)\s+/, "").replace(/[^a-z0-9 ]+/g, " ").trim();
  if (!words) return false;
  const first = words.split(" ")[0];
  return s.includes(` ${words} `) || (first.length >= 3 && s.includes(` ${first} `));
}

/** Opening an app the AI picked. */
export function openAppGate(o: { name: string; bundle: string | null; studentText: string }): Gate {
  if (appDenied(o.name, o.bundle)) return deny(DENIED_APP_LINE(o.name));
  if (!o.bundle) return deny(`I couldn't check what "${show(o.name, 30)}" is, so I left it closed.`);
  if (studentNamesApp(o.studentText, o.name)) return ALLOW;
  return confirm("open_app", `app|${o.bundle.toLowerCase()}`, `Want me to open ${show(o.name, 30)}?`);
}

// ---------- keys --------------------------------------------------------------------------------------------
const MOD_NAMES: Record<string, string> = { cmd: "cmd", command: "cmd", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt", shift: "shift", fn: "fn" };
export function parseCombo(combo: string): { mods: Set<string>; key: string } {
  const parts = String(combo ?? "").toLowerCase().replace(/\s+/g, "").split("+").filter(Boolean);
  const mods = new Set<string>();
  let key = "";
  for (const p of parts) {
    if (MOD_NAMES[p]) mods.add(MOD_NAMES[p]);
    else key = p;
  }
  if (key === "return" || key === "kpenter" || key === "numpadenter") key = "enter";
  if (key === "backspace") key = "delete";
  if (key === "esc") key = "escape";
  return { mods, key };
}
const has = (m: Set<string>, ...xs: string[]) => xs.every((x) => m.has(x)) && m.size === xs.length;
export type KeyClass = "deny" | "submit" | "ok";
/** What a key press can do, from the keys alone. */
export function keyClass(combo: string): KeyClass {
  const { mods, key } = parseCombo(combo);
  if (!key) return "deny";
  // launchers and system escapes: they get around the app list (Spotlight + "terminal" + enter)
  if (key === "space" && (mods.has("cmd") || mods.has("ctrl"))) return "deny";
  if (key === "escape" && mods.has("cmd") && mods.has("alt")) return "deny"; // Force Quit
  if (key === "q" && mods.has("cmd") && (mods.has("shift") || mods.has("ctrl"))) return "deny"; // log out, lock
  if (mods.has("cmd") && mods.has("shift") && ["u", "g", "a", "k"].includes(key)) return "deny"; // Finder: Utilities, Go to folder, Applications, network
  if (["f3", "f4"].includes(key) && mods.size === 0) return "deny"; // Mission Control / Launchpad
  // sends, submits, runs
  if (key === "enter") return "submit";
  if (mods.has("cmd") && ["s", "q", "o", "delete"].includes(key)) return "submit";
  if (has(mods, "cmd", "shift") && ["s", "delete"].includes(key)) return "submit";
  return "ok";
}
const keyCard = (combo: string, where: string) => {
  const { mods, key } = parseCombo(combo);
  const k = [...mods, key].join("+");
  return key === "enter" && mods.size === 0 ? `Want me to press Enter${where ? ` in ${where}` : ""}? That can send or submit it.` : `Want me to press ${k}${where ? ` in ${where}` : ""}?`;
};

/** A key press in screen mode (no page facts: only the keys and the app in front). */
export function screenKeyGate(o: { combo: string; frontName: string; frontBundle: string | null; approved?: boolean }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  const c = keyClass(o.combo);
  if (c === "deny") return deny("I don't use that shortcut: it opens things I'm not allowed to drive.");
  if (c === "ok") return ALLOW;
  const { mods, key } = parseCombo(o.combo);
  // the student already approved submitting / sending for this job: Enter is that
  if (o.approved && key === "enter") return ALLOW;
  return confirm(key === "enter" ? "commit" : "key", `key|${String(o.frontBundle ?? o.frontName).toLowerCase()}|${[...mods].sort().join("+")}+${key}`, keyCard(o.combo, show(o.frontName, 24)));
}

// ---------- elements on a web page ---------------------------------------------------------------------------
/** What the Chrome extension read from the page itself about one element. */
export type ElFacts = {
  tag: string;
  role?: string;
  type?: string;
  label: string;
  href?: string; // the link's full address, as the browser resolved it
  submit?: boolean; // clicking it submits a form
  formAction?: string; // where that form sends its data
  formMethod?: string;
  search?: boolean; // a search box (type=search, role=searchbox, inside a search form)
  editable?: boolean;
};
const SAFE_SUBMIT = /^(search|find|go|next|next page|previous|prev|back|continue|filter|apply filters?|load more|show more|view|refresh|sort|look ?up|search courses|search classes)$/i;
const AMBIGUOUS = /^(ok|okay|yes|y|go|confirm|accept|accept all|allow|agree|i agree|proceed|do it|run|execute|open|install|download|authorize|approve|grant|grant access|continue anyway|trust|enable|connect|link|×|x|→|>|»|✓|✔)$/i;
/** A label too empty or too vague to tell what the click does. */
export function ambiguousLabel(label: string): boolean {
  const l = squash(label);
  if (!l || l.length < 2 || !/[\p{L}\p{N}]/u.test(l)) return true;
  return AMBIGUOUS.test(l.replace(/[.!]+$/, ""));
}
const BUTTON_ROLES = /^(button|menuitem|menuitemcheckbox|link|option)$/i;
function buttonish(el: ElFacts): boolean {
  const tag = (el.tag ?? "").toLowerCase();
  const type = (el.type ?? "").toLowerCase();
  if (el.submit) return true;
  if (tag === "button") return true;
  if (tag === "input" && /^(submit|button|image|reset)$/.test(type)) return true;
  if (el.role && BUTTON_ROLES.test(el.role) && el.role.toLowerCase() !== "link") return true;
  if (tag === "a" && (!el.href || /^javascript:/i.test(el.href) || /#$/.test(el.href))) return true; // a "link" that's really a button
  return false;
}

// ---------- addresses -----------------------------------------------------------------------------------------
const TWO_PART_TLD = /^(co|com|ac|edu|gov|org|net|ne|or|go|sch|nhs|ltd|plc)$/;
/** example.com for www.a.example.com; example.co.uk for x.example.co.uk. */
export function siteOf(host: string): string {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || !h.includes(".")) return h;
  const p = h.split(".");
  if (p.length >= 3 && p[p.length - 1].length === 2 && TWO_PART_TLD.test(p[p.length - 2])) return p.slice(-3).join(".");
  return p.slice(-2).join(".");
}
const parse = (u: string): URL | null => {
  try {
    return new URL(String(u ?? "").trim());
  } catch {
    return null;
  }
};
/** Does this address carry a lot of data in its path or query (how a page could get Milo to leak something)? */
export function exfilLike(u: URL): boolean {
  const q = u.search.slice(1);
  if (q.length > 512) return true;
  for (const part of q.split("&")) {
    const v = part.slice(part.indexOf("=") + 1);
    let d = v;
    try {
      d = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      return true; // broken encoding: someone is hiding something
    }
    if (d.length > 200) return true;
    if (/[A-Za-z0-9+/_-]{60,}={0,2}/.test(d.replace(/\s/g, "")) && !/\s/.test(d.trim())) return true;
  }
  const both = `${u.pathname}${u.search}${u.hash}`;
  if ((both.match(/%(?!20|2[bB])[0-9a-fA-F]{2}/g) ?? []).length >= 16) return true;
  if (/[A-Za-z0-9+/_-]{60,}/.test(u.pathname)) return true;
  if (/[0-9a-fA-F]{48,}/.test(both)) return true;
  if (u.pathname.split("/").some((seg) => seg.length > 120)) return true;
  if (u.hash.length > 300) return true;
  return false;
}
/** Hosts the student's own words name: a URL or domain they said, or a site by name ("search google"). */
export function studentNamesHost(studentText: string, host: string): boolean {
  const s = squash(studentText).toLowerCase();
  const h = String(host ?? "").toLowerCase().replace(/^www\./, "");
  if (!h || !s) return false;
  const site = siteOf(h);
  if (s.includes(h) || s.includes(site)) return true;
  const name = site.split(".")[0];
  return name.length >= 3 && new RegExp(`\\b${name.replace(/[^a-z0-9-]/g, "")}\\b`).test(s);
}
export type NavCtx = {
  from?: string; // the page the browser is on now
  lmsHosts: string[]; // the student's class site (configured), plus D2L's own hosts
  studentText: string; // the student's own request (never the AI's step text)
  link?: boolean; // following a link that's on the page (not an address the AI made up)
};
const D2L_SUFFIXES = [".brightspace.com", ".d2l.com", ".desire2learn.com"];
export function isLmsHost(host: string, lmsHosts: string[]): boolean {
  const h = String(host ?? "").toLowerCase();
  if (D2L_SUFFIXES.some((d) => h.endsWith(d) && h.length > d.length)) return true;
  return lmsHosts.some((x) => {
    const l = String(x ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    return !!l && (h === l || siteOf(h) === siteOf(l));
  });
}
/** Going to an address: a link on the page, or one the AI wants to open. */
export function navGate(target: string, ctx: NavCtx): Gate {
  const u = parse(target);
  if (!u) return deny("That address doesn't look right, so I didn't open it.");
  if (u.protocol !== "https:" && u.protocol !== "http:") return deny(`I don't open ${u.protocol.replace(/:$/, "")}: addresses.`);
  if (u.username || u.password) return deny("I don't open addresses with a hidden sign-in in them.");
  const host = u.hostname.toLowerCase();
  const from = parse(ctx.from ?? "");
  const sameSite = !!from && /^https?:$/.test(from.protocol) && siteOf(from.hostname) === siteOf(host);
  const lms = isLmsHost(host, ctx.lmsHosts);
  const named = studentNamesHost(ctx.studentText, host);
  const googleSearch = /^(www\.)?google\.com$/.test(host) && /^\/search\/?$/.test(u.pathname);
  const known = sameSite || lms || named || googleSearch;
  if (exfilLike(u)) {
    if (!known) return deny(`I didn't open that link: it goes to ${show(host, 40)} and carries a lot of data in the address.`);
    return confirm("navigate", `nav|${u.href}`, `That link carries a lot of data in its address. Want me to open it on ${show(host, 40)}?`);
  }
  if (known || ctx.link) return ALLOW;
  return confirm("navigate", `nav|${siteOf(host)}`, `Want me to go to ${show(host, 40)}? You didn't open that site.`);
}

// ---------- clicks, keys and typing on a web page ------------------------------------------------------------------
export type WebCtx = { url: string; lmsHosts: string[]; studentText: string; approved?: boolean };
const elKey = (el: ElFacts, url: string) => {
  const u = parse(url);
  return `click|${u ? siteOf(u.hostname) : ""}|${(el.tag ?? "").toLowerCase()}|${(el.role ?? "").toLowerCase()}|${(el.type ?? "").toLowerCase()}|${squash(el.label).toLowerCase().slice(0, 60)}`;
};
/** A click on a real element of the page. (Graded work is checked before this: the student turns that in.) */
export function clickGate(el: ElFacts | undefined, ctx: WebCtx): Gate {
  if (!el) return deny("That button isn't on the page anymore, so I didn't click anything.");
  const label = squash(el.label);
  // a commit word on the button itself (Send, Submit, Buy, Delete, Save on a calendar...)
  const commit = needsYes(label, ctx.url);
  if (commit) return ctx.approved ? ALLOW : confirm("commit", elKey(el, ctx.url), `It's all filled in. Want me to click "${show(label, 30)}"?`);
  // a link: where does it go?
  if ((el.tag ?? "").toLowerCase() === "a" && el.href && !/^javascript:/i.test(el.href) && !/^#/.test(el.href)) {
    const u = parse(el.href);
    if (u && /^mailto:|^tel:|^sms:/i.test(u.protocol)) return confirm("commit", elKey(el, ctx.url), `That link starts a message or call. Want me to open it?`);
    const g = navGate(el.href, { from: ctx.url, lmsHosts: ctx.lmsHosts, studentText: ctx.studentText, link: true });
    if (g.verdict !== "allow") return g;
  }
  // a button that sends a form
  if (el.submit) {
    const page = parse(ctx.url);
    const to = parse(el.formAction ?? "") ?? page;
    if (to && !/^https?:$/.test(to.protocol)) return deny("That form doesn't send to a web address, so I left it alone.");
    if (to && page && siteOf(to.hostname) !== siteOf(page.hostname) && !isLmsHost(to.hostname, ctx.lmsHosts))
      return ctx.approved ? ALLOW : confirm("commit", elKey(el, ctx.url), `That button sends the form to ${show(to.hostname, 40)}. Want me to click it?`);
    if (to && exfilLike(to)) return confirm("commit", elKey(el, ctx.url), `That form sends a lot of data. Want me to click "${show(label, 30) || "it"}"?`);
    if (!ambiguousLabel(label) && SAFE_SUBMIT.test(label.replace(/[.!]+$/, ""))) return ALLOW;
    return ctx.approved && !ambiguousLabel(label) ? ALLOW : confirm("commit", elKey(el, ctx.url), ambiguousLabel(label) ? `That button sends a form and has no clear name. Want me to click it?` : `Want me to click "${show(label, 30)}"? It sends the form.`);
  }
  // a button with no clear name: can't tell what it does
  if (buttonish(el) && ambiguousLabel(label)) return confirm("click", elKey(el, ctx.url), label ? `Want me to click "${show(label, 20)}"? I can't tell what it does.` : "Want me to click that unlabeled button? I can't tell what it does.");
  return ALLOW;
}
const AI_CHAT_HOSTS = /^(chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|www\.perplexity\.ai|perplexity\.ai|copilot\.microsoft\.com)$/;
/** A key press on a web page: Enter in a search box is fine; Enter anywhere else can submit, so it waits. */
export function webKeyGate(combo: string, focused: ElFacts | undefined, ctx: WebCtx): Gate {
  const c = keyClass(combo);
  if (c === "deny") return deny("I don't use that shortcut: it opens things I'm not allowed to drive.");
  if (c === "ok") return ALLOW;
  const { mods, key } = parseCombo(combo);
  const u = parse(ctx.url);
  const host = u?.hostname.toLowerCase() ?? "";
  if (key === "enter" && mods.size === 0) {
    if (focused?.search) return ALLOW;
    // "ask ChatGPT X" means send it (the student asked); never on mail, chat and other personal sites
    if (focused && AI_CHAT_HOSTS.test(host) && (focused.editable || (focused.tag ?? "").toLowerCase() === "textarea")) return ALLOW;
    if (ctx.approved) return ALLOW;
    return confirm("commit", `key|${siteOf(host)}|enter|${squash(focused?.label).toLowerCase().slice(0, 40)}`, `Want me to press Enter in "${show(focused?.label ?? "this box", 24) || "this box"}"? That can send or submit it.`);
  }
  if (key === "enter" && ctx.approved) return ALLOW;
  return confirm(key === "enter" ? "commit" : "key", `key|${siteOf(host)}|${[...mods].sort().join("+")}+${key}`, keyCard(combo, host ? show(host, 30) : ""));
}
/** Typing into a box on a web page (filling a field is everyday help). Never a password box. */
export function webTypeGate(el: ElFacts | undefined): Gate {
  if (!el) return deny("That box isn't on the page anymore, so I didn't type anything.");
  if ((el.type ?? "").toLowerCase() === "password") return deny("I never type passwords. Type it in yourself and tell me when you're in.");
  return ALLOW;
}

// ---------- screen mode (screenshots + the accessibility tree) ------------------------------------------------------
/** What macOS's accessibility tree says is under a point: read on this Mac, not guessed from the screenshot. */
export type AxFacts = { role: string; subrole?: string; label: string; bundle: string; app: string };
const AX_BUTTONS = /^(AXButton|AXMenuItem|AXMenuButton|AXMenuBarItem|AXLink|AXPopUpButton|AXDisclosureTriangle)$/;
const TURN_IN = /^\W*(submit|turn (it )?in|hand in|finish attempt|submit (quiz|attempt|assignment|answers?|all|test|exam)|save (all )?and submit|finish (quiz|test|exam)|end (quiz|test|exam))\b/i;
export function screenClickGate(o: { ax: AxFacts | null; frontName: string; frontBundle: string | null; double?: boolean; approved?: boolean; at: { x: number; y: number } }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  const spot = `${Math.round(o.at.x / 40)},${Math.round(o.at.y / 40)}`;
  if (!o.ax) return confirm("click", `click?|${String(o.frontBundle ?? "").toLowerCase()}|${spot}`, "Want me to click there? I couldn't read what that button is.");
  if (appDenied(o.ax.app, o.ax.bundle)) return deny(DENIED_APP_LINE(o.ax.app || o.frontName));
  if (o.ax.role === "AXDockItem" || /com\.apple\.dock/i.test(o.ax.bundle)) return confirm("open_app", `dock|${squash(o.ax.label).toLowerCase()}`, `Want me to open ${show(o.ax.label, 30) || "that"} from the Dock?`);
  if (o.double && /com\.apple\.finder/i.test(o.ax.bundle)) return confirm("open_app", `finder-open|${squash(o.ax.label).toLowerCase()}`, `Want me to open "${show(o.ax.label, 30)}" in Finder?`);
  const label = squash(o.ax.label);
  const button = AX_BUTTONS.test(o.ax.role);
  if (!button) return ALLOW; // a text box, a page, a cell, a checkbox: no commit there
  if (isBrowserBundle(o.ax.bundle) && TURN_IN.test(label)) return deny(TURN_IN_LINE);
  const k = `axclick|${o.ax.bundle.toLowerCase()}|${o.ax.role}|${label.toLowerCase().slice(0, 60)}`;
  if (needsYes(label, "") || /^\W*(save|done|reply|share|invite|confirm)\b/i.test(label)) return o.approved ? ALLOW : confirm("commit", k, `Want me to click "${show(label, 30)}"?`);
  if (ambiguousLabel(label)) return confirm("click", k, label ? `Want me to click "${show(label, 20)}"? I can't tell what it does.` : "Want me to click that unlabeled button? I can't tell what it does.");
  return ALLOW;
}
/** Typing in screen mode: only into everyday apps, and never a line break without a yes. */
export function screenTypeGate(o: { text: string; frontName: string; frontBundle: string | null }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  const b = String(o.frontBundle ?? "").toLowerCase();
  if (/[\r\n]/.test(o.text)) return confirm("type", `type-nl|${b}`, `Want me to type that into ${show(o.frontName, 24)}? It has a line break, which can send it.`);
  if (TYPE_OK_BUNDLES.has(b)) return ALLOW;
  return confirm("type", `type|${b}`, `Want me to type into ${show(o.frontName, 24)}?`);
}
