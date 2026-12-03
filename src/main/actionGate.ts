/** Pure (no Electron): safe to unit test.
 *
 * The gates every computer action passes before Milo's hands move. Each rule decides from the ACTION itself and
 * from facts read on this Mac (the app's bundle id, the real element from the page or the accessibility tree, the
 * URL), never from words the AI wrote: page text can steer the AI, so the AI's words can't approve anything. Labels
 * and ARIA come from the page too, so they can only make an action riskier, never safer. When a fact is missing,
 * the gate fails closed (it asks, or it refuses). A yes is always for one exact action (see consent.ts).
 */
import { needsYes, TURN_IN_LINE } from "./commit";
import { APPS, SITES } from "./quick";

/** results / form: one card for a bounded run of steps in this task (open results from one search; go through
 *  one form's pages), capped in uses and time (see consent.ts). Every other kind is one card per action. */
export type HoldKind = "open_app" | "type" | "key" | "click" | "commit" | "navigate" | "results" | "form";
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
/** A short fingerprint of a text (so a yes to typing one thing isn't a yes to typing another). */
export function hashText(t: string): string {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + ":" + t.length;
}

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
    "com.keepersecurity.passwordmanager", "com.nordpass.macos.NordPass", "com.proton.pass", "in.sinew.Enpass-Desktop",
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

const words = (s: string) => ` ${squash(s).toLowerCase().replace(/[^a-z0-9.]+/g, " ").replace(/\.(?=\s|$)/g, "")} `;
/** Did the student's own words name this app, exactly? ("open notes" names Notes; "word" names Microsoft Word.) */
export function studentNamesApp(studentText: string, appName: string): boolean {
  const s = words(studentText);
  const app = squash(appName).toLowerCase().replace(/\.app$/, "");
  if (!app) return false;
  if (s.includes(` ${app.replace(/[^a-z0-9.]+/g, " ").trim()} `)) return true;
  // a fixed list of everyday names for apps ("chrome" -> Google Chrome), never a partial match
  return Object.entries(APPS).some(([alias, real]) => real.toLowerCase() === app && s.includes(` ${alias} `));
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
/** What a key press can do, from the keys alone. "submit" = can send, run, open or switch things: needs a yes. */
export function keyClass(combo: string): KeyClass {
  const { mods, key } = parseCombo(combo);
  if (!key) return "deny";
  // launchers and system escapes: they get around the app list (Spotlight + "terminal" + enter)
  if (key === "space" && (mods.has("cmd") || mods.has("ctrl"))) return "deny";
  if (key === "escape" && mods.has("cmd") && mods.has("alt")) return "deny"; // Force Quit
  if (key === "q" && mods.has("cmd") && (mods.has("shift") || mods.has("ctrl"))) return "deny"; // log out, lock
  if (mods.has("cmd") && mods.has("shift") && ["u", "g", "a", "k"].includes(key)) return "deny"; // Finder: Utilities, Go to folder, Applications, network
  if (["f3", "f4"].includes(key) && mods.size === 0) return "deny"; // Mission Control / Launchpad
  // sends, submits, runs, opens, switches apps
  if (key === "enter") return "submit";
  // Space presses a focused button or ticks a box (with Shift too); with Option it opens launchers (Alfred, Raycast)
  if (key === "space") return "submit";
  if (mods.has("cmd") && ["s", "q", "o", "delete", "tab", "down"].includes(key)) return "submit";
  if (has(mods, "cmd", "shift") && ["s", "delete"].includes(key)) return "submit";
  return "ok";
}
const keyCard = (combo: string, where: string) => {
  const { mods, key } = parseCombo(combo);
  const k = [...mods, key].join("+");
  return key === "enter" && mods.size === 0 ? `Want me to press Enter${where ? ` in ${where}` : ""}? That can send or submit it.` : `Want me to press ${k}${where ? ` in ${where}` : ""}?`;
};
const comboKey = (combo: string) => {
  const { mods, key } = parseCombo(combo);
  return `${[...mods].sort().join("+")}+${key}`;
};

/** A key press in screen mode (no page facts: only the keys and the app in front). Enter and Space can press
 *  whatever is focused, which screen mode can't see, so they always ask. */
export function screenKeyGate(o: { combo: string; frontName: string; frontBundle: string | null }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  const c = keyClass(o.combo);
  if (c === "deny") return deny("I don't use that shortcut: it opens things I'm not allowed to drive.");
  if (c === "ok") return ALLOW;
  const { key } = parseCombo(o.combo);
  const k = `key|${String(o.frontBundle ?? o.frontName).toLowerCase()}|${comboKey(o.combo)}`;
  if (key === "space") return confirm("commit", k, `Want me to press Space in ${show(o.frontName, 24)}? That can press a button or send something.`);
  return confirm(key === "enter" ? "commit" : "key", k, keyCard(o.combo, show(o.frontName, 24)));
}

// ---------- addresses -----------------------------------------------------------------------------------------
/** Suffixes where anyone can have their own site under one name: example.github.io is its own site. */
const PUBLIC_SUFFIXES = [
  "co.uk", "ac.uk", "gov.uk", "org.uk", "ltd.uk", "plc.uk", "net.uk", "sch.uk", "nhs.uk", "com.au", "edu.au", "net.au", "org.au", "gov.au",
  "co.nz", "ac.nz", "org.nz", "co.jp", "ac.jp", "ne.jp", "or.jp", "com.br", "com.mx", "co.in", "ac.in", "co.za", "ac.za", "com.sg", "edu.sg",
  "com.cn", "edu.cn", "com.hk", "co.kr", "ac.kr", "com.tw", "edu.tw", "co.il", "ac.il", "com.tr", "edu.tr",
  "github.io", "githubusercontent.com", "gitlab.io", "vercel.app", "netlify.app", "pages.dev", "workers.dev", "web.app", "firebaseapp.com",
  "herokuapp.com", "blogspot.com", "wordpress.com", "wixsite.com", "squarespace.com", "weebly.com", "notion.site", "azurewebsites.net",
  "cloudfront.net", "s3.amazonaws.com", "appspot.com", "glitch.me", "onrender.com", "fly.dev", "ngrok.io", "ngrok-free.app", "replit.app",
  "repl.co", "surge.sh", "neocities.org", "carrd.co", "framer.app", "webflow.io", "sharepoint.com", "canva.site", "translate.goog",
  "codeberg.page", "deno.dev", "railway.app", "sites.google.com", "googleusercontent.com", "storage.googleapis.com",
];
/** The registrable site of a host: example.com for www.a.example.com, example.co.uk, me.github.io. A host that is
 *  itself a shared suffix (sites.google.com) is its own site, never part of google.com. */
export function siteOf(host: string): string {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || !h.includes(".")) return h;
  const suffix = PUBLIC_SUFFIXES.filter((s) => h === s || h.endsWith(`.${s}`)).sort((a, b) => b.length - a.length)[0];
  const p = h.split(".");
  if (suffix) {
    const n = suffix.split(".").length;
    return p.length > n ? p.slice(-(n + 1)).join(".") : h;
  }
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
/** Words in an address that do something even on a plain visit (log out, delete, pay, unsubscribe, a token). */
// matched inside a path segment too (deleteaccount, closeaccount, /user/logoutnow); "pay" only where a word starts,
// so /display and /replay don't count
const RISKY_URL_WORD = /(delete|remove|logout|log-out|log_out|signout|sign-out|sign_out|unsubscribe|cancel|checkout|confirm|token|closeaccount|close-account|deactivate|(^|[^a-z])pay)/i;
export function riskyUrl(u: URL): boolean {
  if (decodeSafe(u.pathname).split("/").some((seg) => RISKY_URL_WORD.test(seg))) return true;
  for (const [k, v] of u.searchParams) if (RISKY_URL_WORD.test(k) || (/^[a-z_-]{2,20}$/i.test(v.trim()) && RISKY_URL_WORD.test(v.trim()))) return true;
  return false;
}
/** Decoded until it stops changing (at most 3 times), so %2564elete is read as delete. */
function decodeSafe(s: string) {
  let out = s;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
}
/** A web address carried inside another one's query (?url=, ?next=, ?q=https://...), or a Google redirect link. */
export function embeddedTarget(u: URL): string | null {
  for (const [, v] of u.searchParams) {
    const t = v.trim();
    if (/^(https?:)?\/\//i.test(t)) return t.startsWith("//") ? `https:${t}` : t;
    if (/^(javascript|data|file|vbscript):/i.test(t)) return t;
  }
  return null;
}
/** Everyday site names the student might say, mapped to one exact site each ("youtube" -> youtube.com). */
const NAMED_SITES: [string, string][] = [
  ...Object.entries(SITES).map(([name, [url]]) => [name, siteOf(new URL(url).hostname)] as [string, string]),
  ["google", "google.com"], ["chatgpt", "chatgpt.com"], ["chat gpt", "chatgpt.com"], ["claude", "claude.ai"],
  ["perplexity", "perplexity.ai"], ["bing", "bing.com"], ["duckduckgo", "duckduckgo.com"], ["khan academy", "khanacademy.org"],
  ["chegg", "chegg.com"], ["coursera", "coursera.org"],
];
/** Names that mean one exact host, not a whole site ("gemini" is gemini.google.com, not all of google.com). */
const NAMED_HOSTS: [string, string][] = [["gemini", "gemini.google.com"], ["google gemini", "gemini.google.com"]];
/** Did the student's own words name this host? Only an exact host or site they said ("tcu.edu", "youtube.com"),
 *  or a site by its everyday name from a fixed list ("youtube"). Never a partial or any-TLD match. */
export function studentNamesHost(studentText: string, host: string): boolean {
  const s = words(studentText);
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (!h || !s.trim()) return false;
  const site = siteOf(h);
  if (s.includes(` ${h} `) || s.includes(` ${h.replace(/^www\./, "")} `) || s.includes(` ${site} `)) return true;
  if (NAMED_HOSTS.some(([name, named]) => named === h && s.includes(` ${name} `))) return true;
  return NAMED_SITES.some(([name, named]) => named === site && s.includes(` ${name} `));
}
export type NavCtx = {
  from?: string; // the page the browser is on now
  lmsHosts: string[]; // the student's own class site hosts (exact), from Milo's settings
  studentText: string; // the student's own words (never the AI's step text)
};
/** The class site: only the exact hosts the student set up (their school's tenant, not all of brightspace.com). */
export function isLmsHost(host: string, lmsHosts: string[]): boolean {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  return !!h && lmsHosts.some((x) => String(x ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "") === h);
}
/** A host that looks like a school's class site but isn't the student's own (a lookalike sign-in page). */
export const lmsLookalike = (host: string, lmsHosts: string[]) =>
  !isLmsHost(host, lmsHosts) && /brightspace|d2l|desire2learn|instructure|canvas|blackboard|moodle|schoology|tcu/i.test(host);
/** The search engines Milo uses, with each one's results path (exact hosts, https only). */
export const SEARCH_ENGINES: Record<string, RegExp> = {
  "www.google.com": /^\/search\/?$/, "www.bing.com": /^\/search\/?$/, "duckduckgo.com": /^\/(html\/?)?$/, "search.brave.com": /^\/search\/?$/,
};
export const isSearchResults = (u: URL | null) => !!u && u.protocol === "https:" && !!SEARCH_ENGINES[u.hostname] && SEARCH_ENGINES[u.hostname].test(u.pathname);
const ACCOUNT_HOSTS = /^(myaccount\.google\.com|accounts\.google\.com|accounts\.youtube\.com|appleid\.apple\.com|account\.apple\.com|account\.microsoft\.com|login\.microsoftonline\.com|login\.live\.com)$/;
/** Going to an address: a link on the page, or one the AI wants to open. */
export function navGate(target: string, ctx: NavCtx, depth = 0): Gate {
  const u = parse(target);
  if (!u) return deny("That address doesn't look right, so I didn't open it.");
  if (u.protocol !== "https:" && u.protocol !== "http:") return deny(`I don't open ${u.protocol.replace(/:$/, "")}: addresses.`);
  if (u.username || u.password) return deny("I don't open addresses with a hidden sign-in in them.");
  const host = u.hostname.toLowerCase();
  const exact = `nav|${u.origin}${u.pathname}${u.search}`;
  // a redirect link (google.com/url?q=, ?next=, ?url=): judge where it really goes, as if going there directly
  const inner = embeddedTarget(u);
  if (inner) {
    if (depth > 2) return deny("That link bounces through too many places, so I didn't open it.");
    // judged from the page we're on now, never from the redirector: a same-site redirect to elsewhere is elsewhere
    const g = navGate(inner, ctx, depth + 1);
    if (g.verdict !== "allow") return g.verdict === "confirm" ? { ...g, key: exact } : g;
  }
  const from = parse(ctx.from ?? "");
  const sameSite = !!from && /^https?:$/.test(from.protocol) && siteOf(from.hostname) === siteOf(host);
  // account pages (sign-in, account settings) are never "known": a page could send Milo there to change things
  const accountPage = ACCOUNT_HOSTS.test(host);
  const known = !accountPage && (sameSite || isLmsHost(host, ctx.lmsHosts) || studentNamesHost(ctx.studentText, host) || (host === "www.google.com" && /^\/search\/?$/.test(u.pathname)));
  if (exfilLike(u)) {
    if (!known) return deny(`I didn't open that link: it goes to ${show(host, 40)} and carries a lot of data in the address.`);
    return confirm("navigate", exact, `That link carries a lot of data in its address. Want me to open it on ${show(host, 40)}?`);
  }
  if (riskyUrl(u)) return confirm("navigate", exact, `That link can change something just by opening it (${show(u.pathname, 30)}). Want me to open it?`);
  if (known) return ALLOW;
  if (lmsLookalike(host, ctx.lmsHosts)) return confirm("navigate", exact, `${show(host, 40)} looks like a class site but isn't yours. Want me to go there anyway?`);
  return confirm("navigate", exact, `Want me to go to ${show(host, 40)}? You didn't open that site.`);
}

// ---------- elements on a web page ---------------------------------------------------------------------------
/** What the Chrome extension read from the page itself about one element. */
export type ElFacts = {
  elId?: string; // the extension's private id for this exact element
  tag: string; // the real tagName
  inputType?: string; // the real input type (the element's .type, not the attribute)
  name?: string; // the element's name (a search box is name=q)
  role?: string;
  type?: string;
  label: string;
  href?: string; // the link's full address, as the browser resolved it
  submit?: boolean; // clicking it submits a form
  formAction?: string; // where its form sends its data (read with the browser's own getter: can't be clobbered)
  formMethod?: string;
  formSearch?: boolean; // its form has a real <input type=search>
  formSensitive?: boolean; // its form has a password, file or card field
  // for a text box: what Enter would really press (the form's default submit button) and whether the form's
  // submit buttons send to different places (then Enter can't be judged from the form alone)
  defaultAction?: string;
  defaultMethod?: string;
  formMixed?: boolean;
  altLabel?: string; // the text the student actually sees on it, when it differs from the label (aria-label)
  editable?: boolean;
};
const AMBIGUOUS = /^(ok|okay|yes|y|go|confirm|accept|accept all|allow|agree|i agree|proceed|do it|run|execute|open|install|download|authorize|approve|grant|grant access|continue anyway|trust|enable|connect|link|×|x|→|>|»|✓|✔)$/i;
/** A label too empty or too vague to tell what the click does. */
export function ambiguousLabel(label: string): boolean {
  const l = squash(label);
  if (!l || l.length < 2 || !/[\p{L}\p{N}]/u.test(l)) return true;
  return AMBIGUOUS.test(l.replace(/[.!]+$/, ""));
}
/** Labels that make a form send riskier (they never make anything safer). */
const SIGNUP_WORDS = /\b(register|sign ?up|enroll|apply|join|subscribe|create (an )?account|agree)\b/i;
const NEXT_LABEL = /^(next|next page|continue|back|previous|prev)$/i;
/** Words on a button that send, buy, change or agree to something: always a card for that one click. */
export const COMMIT_WORDS = /\b(pay|order|purchase|check ?out|buy|donate|book|reserve|subscribe|upgrade|transfer|send|delete|remove|cancel|confirm|finish|complete|done|save|yes|agree|accept|authorize|allow|submit|post|publish)\b/i;
/** Class-site pages where a "Next" can hand in or post something: quizzes, dropboxes, discussions, surveys... */
const LMS_RISKY_PATH = /quiz|quizzing|dropbox|folder|discussion|threads|post|submit|assignment|grade|survey|selfassess|checklist|attempt/i;
const BUTTON_ROLES = /^(button|menuitem|menuitemcheckbox|option)$/i;
function buttonish(el: ElFacts): boolean {
  const tag = (el.tag ?? "").toLowerCase();
  const type = (el.inputType ?? el.type ?? "").toLowerCase();
  if (el.submit) return true;
  if (tag === "button") return true;
  if (tag === "input" && /^(submit|button|image|reset)$/.test(type)) return true;
  if (el.role && BUTTON_ROLES.test(el.role)) return true;
  if (tag === "a" && (!el.href || /^javascript:/i.test(el.href) || /#$/.test(el.href))) return true; // a "link" that's really a button
  return false;
}
/** A box you type text into (where Space and Enter are typing, or a send at most). */
export function textBox(el: ElFacts | undefined): boolean {
  if (!el) return false;
  const tag = (el.tag ?? "").toLowerCase();
  if (tag === "textarea" || el.editable) return true;
  return tag === "input" && /^(|text|search|email|url|tel|number)$/.test((el.inputType ?? "").toLowerCase());
}
/** taskKey: what a task-level card (search results, one form) is tied to: this task or job step. */
export type WebCtx = { url: string; lmsHosts: string[]; studentText: string; taskKey?: string };
/** The exact action a yes is for: where the page is, and everything that tells this element apart. */
export function elKey(el: ElFacts, url: string, verb = "click"): string {
  const u = parse(url);
  const page = u ? `${u.origin}${u.pathname}` : "";
  return [verb, page, el.elId ?? "", (el.tag ?? "").toLowerCase(), (el.role ?? "").toLowerCase(), (el.inputType ?? el.type ?? "").toLowerCase(), squash(el.label).toLowerCase().slice(0, 80), el.href ?? "", el.formAction ?? "", (el.formMethod ?? "").toLowerCase()].join("|");
}
/** Where a form sends: its own (unclobberable) action, or null if that can't be read. Never guessed from the page. */
function formTarget(f: { formAction?: string }, page: URL | null): URL | null {
  if (f.formAction) return parse(f.formAction);
  return page;
}
/** For Enter in a text box: what the form's default submit button would really do. */
const enterSends = (f: ElFacts): ElFacts => (f.defaultAction || f.defaultMethod ? { ...f, formAction: f.defaultAction || f.formAction, formMethod: f.defaultMethod || f.formMethod } : f);
/** A plain GET search on this same site: the one kind of form send that needs no yes. Decided only from the
 *  element types and the form's own method and address, never from a label. */
function safeSearchSend(f: { formAction?: string; formMethod?: string; formSearch?: boolean; formMixed?: boolean }, pageUrl: string): boolean {
  if (f.formMixed) return false;
  const page = parse(pageUrl);
  const to = formTarget(f, page);
  return !!page && !!to && !!f.formSearch && (f.formMethod ?? "").toLowerCase() === "get" && /^https?:$/.test(to.protocol) && siteOf(to.hostname) === siteOf(page.hostname) && !exfilLike(to) && !riskyUrl(to);
}
/** Enter in a known search engine's own search box (name=q, GET, sending to its own results page). */
function engineSearch(f: ElFacts, pageUrl: string): boolean {
  const page = parse(pageUrl);
  const to = f.formAction ? parse(f.formAction) : null;
  if (!page || !to || page.protocol !== "https:" || to.protocol !== "https:" || page.port || to.port || f.formMixed) return false;
  const path = SEARCH_ENGINES[page.hostname];
  return !!path && to.hostname === page.hostname && path.test(to.pathname) && (f.formMethod ?? "").toLowerCase() === "get" && f.name === "q" && textBox(f) && !exfilLike(to);
}
/** Where a search engine's own result link really goes (Google /url?q=, DuckDuckGo /l/?uddg=, Bing /ck/a?u=a1...),
 *  or null if it's not one of those or can't be decoded. */
export function decodeResultLink(u: URL): string | null {
  const h = u.hostname.toLowerCase();
  const q = (k: string) => u.searchParams.get(k);
  if (/^(www\.)?google\.com$/.test(h) && u.pathname === "/url") return q("q") || q("url");
  if (/^(html\.)?duckduckgo\.com$/.test(h) && /^\/l\/?$/.test(u.pathname)) return q("uddg");
  if (h === "www.bing.com" && u.pathname === "/ck/a") {
    const v = q("u");
    if (!v || !v.startsWith("a1")) return null;
    try {
      const b64 = v.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      const out = Buffer.from(b64 + "===".slice((b64.length + 3) % 4), "base64").toString("utf8");
      return /^https?:\/\//i.test(out) ? out : null;
    } catch {
      return null;
    }
  }
  return null;
}
/** A link on a search results page: never "same site". The engine's own redirect links are decoded to their real
 *  target; anything that can't be is its own card. The real target gets every check, then one card per search covers
 *  opening plain results. */
function resultLinkGate(u: URL | null, key: string, page: URL, ctx: WebCtx): Gate {
  if (!u) return deny("That link doesn't look right, so I didn't open it.");
  const engineLink = !!SEARCH_ENGINES[u.hostname] || siteOf(u.hostname) === siteOf(page.hostname);
  if (engineLink && isSearchResults(u) && !exfilLike(u)) return ALLOW; // the next page of results, another search
  const real = engineLink ? parse(decodeResultLink(u) ?? "") : u;
  if (!real) return confirm("navigate", key, "Want me to open that link? I couldn't tell where it really goes.");
  const g = navGate(real.href, { lmsHosts: ctx.lmsHosts, studentText: ctx.studentText });
  if (g.verdict !== "confirm") return g;
  const plain = real.protocol === "https:" && !real.port && !exfilLike(real) && !riskyUrl(real) && !lmsLookalike(real.hostname, ctx.lmsHosts) && !ACCOUNT_HOSTS.test(real.hostname) && !embeddedTarget(real);
  if (plain && ctx.taskKey) return confirm("results", `results|${ctx.taskKey}|${page.origin}`, `Want me to open results from this search? Up to 5 sites, for this request.`);
  return { ...g, key };
}
/** A click on a real element of the page. (Graded work is checked before this: the student turns that in.) */
export function clickGate(el: ElFacts | undefined, ctx: WebCtx): Gate {
  if (!el) return deny("That button isn't on the page anymore, so I didn't click anything.");
  const label = squash(el.label);
  const seen = squash(el.altLabel); // the visible text, when it differs from the label
  const key = elKey(el, ctx.url);
  const page = parse(ctx.url);
  // a commit word on the button itself, in its label or its visible text: always the student's yes
  for (const l of [label, seen].filter(Boolean))
    if (needsYes(l, ctx.url) || ((el.submit || buttonish(el)) && COMMIT_WORDS.test(l))) return confirm("commit", key, `Want me to click "${show(l, 30)}"? That can send, save or confirm something.`);
  // a button whose label says one thing and whose text says another: can't tell which is true
  const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if ((el.submit || buttonish(el)) && label && seen && norm(label) !== norm(seen) && !norm(seen).includes(norm(label)) && !norm(label).includes(norm(seen)))
    return confirm("click", key, `That button is labeled "${show(label, 20)}" but shows "${show(seen, 20)}". Want me to click it?`);
  // a link: where does it go? (a new site gets the same card as going there directly)
  if ((el.tag ?? "").toLowerCase() === "a" && el.href && !/^javascript:/i.test(el.href) && !/^#/.test(el.href)) {
    const u = parse(el.href);
    if (u && /^(mailto|tel|sms):$/i.test(u.protocol)) return confirm("commit", key, `That link starts a message or call. Want me to open it?`);
    if (isSearchResults(page)) return resultLinkGate(u, key, page!, ctx);
    const g = navGate(el.href, { from: ctx.url, lmsHosts: ctx.lmsHosts, studentText: ctx.studentText });
    if (g.verdict === "deny") return g;
    if (g.verdict === "confirm") return { ...g, key };
  }
  // a button that sends a form: only a same-site GET search goes without a yes
  if (el.submit) {
    if (el.formAction && !parse(el.formAction)) return confirm("commit", key, `I couldn't tell where that form sends. Want me to click "${show(label, 30) || "it"}"?`);
    const to = formTarget(el, page);
    if (!to) return confirm("commit", key, `I couldn't tell where that form sends. Want me to click "${show(label, 30) || "it"}"?`);
    if (!/^https?:$/.test(to.protocol)) return deny("That form doesn't send to a web address, so I left it alone.");
    if (safeSearchSend(el, ctx.url)) return ALLOW;
    if (page && siteOf(to.hostname) !== siteOf(page.hostname)) return confirm("commit", key, `That button sends the form to ${show(to.hostname, 40)}. Want me to click it?`);
    if (exfilLike(to) || riskyUrl(to)) return confirm("commit", key, `That form sends a lot of data or changes something. Want me to click "${show(label, 30) || "it"}"?`);
    // going through a form's pages (Next / Continue / Back only): never a sign-up, never a form with a password,
    // file or card field, never a class-site quiz, dropbox, discussion, survey or the like (page or target)
    const nextLike = (l: string) => NEXT_LABEL.test(l.replace(/[.!]+$/, ""));
    const pageStep = !!page && to.origin === page.origin && !el.formSensitive && !SIGNUP_WORDS.test(`${label} ${seen}`) && nextLike(label) && (!seen || nextLike(seen));
    if (pageStep && isLmsHost(page!.hostname, ctx.lmsHosts)) {
      if (!el.formAction || LMS_RISKY_PATH.test(decodeSafe(page!.pathname + page!.search)) || LMS_RISKY_PATH.test(decodeSafe(to.pathname + to.search)))
        return confirm("commit", key, `Want me to click "${show(label, 30)}"? On this class page it could hand something in.`);
      return { verdict: "allow" };
    }
    if (pageStep && ctx.taskKey) return confirm("form", `form|${ctx.taskKey}|${page!.origin}`, `Want me to go through this form on ${show(page!.hostname, 40)}? I'll only press Next, Continue or Back, up to ${FORM_PAGES} pages. Anything else still asks.`);
    return confirm("commit", key, ambiguousLabel(label) ? `That button sends a form and has no clear name. Want me to click it?` : `Want me to click "${show(label, 30)}"? It sends the form.`);
  }
  // a button with no clear name: can't tell what it does
  if (buttonish(el) && ambiguousLabel(label)) return confirm("click", key, label ? `Want me to click "${show(label, 20)}"? I can't tell what it does.` : "Want me to click that unlabeled button? I can't tell what it does.");
  return ALLOW;
}
/** How many pages one "go through this form" card covers. */
export const FORM_PAGES = 8;
const AI_CHAT_HOSTS = /^(chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com|www\.perplexity\.ai|perplexity\.ai|copilot\.microsoft\.com)$/;
/** A key press on a web page. Enter and Space press whatever is focused: they go ahead only in a text box, and
 *  Enter only where it's a plain search or a chat the student asked for. Anything else asks. */
export function webKeyGate(combo: string, focused: ElFacts | undefined, ctx: WebCtx): Gate {
  const c = keyClass(combo);
  if (c === "deny") return deny("I don't use that shortcut: it opens things I'm not allowed to drive.");
  if (c === "ok") return ALLOW;
  const { mods, key } = parseCombo(combo);
  const u = parse(ctx.url);
  const host = u?.hostname.toLowerCase() ?? "";
  const where = focused ? elKey(focused, ctx.url, `key:${comboKey(combo)}`) : `key|${u ? u.origin + u.pathname : ""}|${comboKey(combo)}`;
  if (key === "space") {
    if (textBox(focused) && [...mods].every((m) => m === "shift")) return ALLOW; // typing a space
    return confirm("commit", where, `Want me to press Space on "${show(focused?.label ?? "", 24) || "what's selected"}"? That presses it, which can send or submit it.`);
  }
  if (key === "enter" && mods.size === 0) {
    if (!textBox(focused)) return confirm("commit", where, `Want me to press Enter on "${show(focused?.label ?? "", 24) || "what's selected"}"? That clicks or sends it.`);
    const sends = enterSends(focused!);
    const searchBox = (focused!.tag ?? "").toLowerCase() === "input" && (focused!.inputType ?? "").toLowerCase() === "search";
    if (searchBox && safeSearchSend(sends, ctx.url)) return ALLOW;
    if (engineSearch(sends, ctx.url)) return ALLOW;
    // "ask ChatGPT X": the student named that chat in this request, so sending to it is what they asked for
    if (AI_CHAT_HOSTS.test(host) && studentNamesHost(ctx.studentText, host) && (focused!.editable || (focused!.tag ?? "").toLowerCase() === "textarea")) return ALLOW;
    return confirm("commit", where, `Want me to press Enter in "${show(focused?.label ?? "", 24) || "this box"}"? That can send or submit it.`);
  }
  return confirm(key === "enter" ? "commit" : "key", where, keyCard(combo, host ? show(host, 30) : ""));
}
/** Typing into a box on a web page (filling a field is everyday help). Never a password box. */
export function webTypeGate(el: ElFacts | undefined): Gate {
  if (!el) return deny("That box isn't on the page anymore, so I didn't type anything.");
  if ((el.inputType ?? el.type ?? "").toLowerCase() === "password") return deny("I never type passwords. Type it in yourself and tell me when you're in.");
  return ALLOW;
}

// ---------- screen mode (screenshots + the accessibility tree) ------------------------------------------------------
/** What macOS's accessibility tree says is under a point: read on this Mac, not guessed from the screenshot.
 *  press: the element itself can be pressed (it has the AXPress action). */
export type AxFacts = { role: string; subrole?: string; label: string; bundle: string; app: string; press?: boolean };
const AX_BUTTONS = /^(AXButton|AXMenuItem|AXMenuButton|AXMenuBarItem|AXLink|AXPopUpButton|AXDisclosureTriangle)$/;
const TURN_IN = /^\W*(submit|turn (it )?in|hand in|finish attempt|submit (quiz|attempt|assignment|answers?|all|test|exam)|save (all )?and submit|finish (quiz|test|exam)|end (quiz|test|exam))\b/i;
export const axKey = (ax: AxFacts, at: { x: number; y: number }, verb = "axclick") =>
  `${verb}|${ax.bundle.toLowerCase()}|${ax.role}|${ax.subrole ?? ""}|${squash(ax.label).toLowerCase().slice(0, 80)}|${Math.round(at.x / 20)},${Math.round(at.y / 20)}`;
/** Same element as the one the student said yes to? (Read again right before the click.) */
export const sameAx = (a: AxFacts | null, b: AxFacts | null) =>
  !!a && !!b && a.role === b.role && (a.subrole ?? "") === (b.subrole ?? "") && squash(a.label) === squash(b.label) && a.bundle.toLowerCase() === b.bundle.toLowerCase();
/** Native Mac menus (not a web page's) where Return picks the highlighted option. */
export const nativeMenu = (ax: AxFacts | null) => !!ax && !isBrowserBundle(ax.bundle) && /^(AXPopUpButton|AXComboBox|AXMenuButton)$/.test(ax.role);
export function screenClickGate(o: { ax: AxFacts | null; frontName: string; frontBundle: string | null; double?: boolean; at: { x: number; y: number } }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  if (!o.ax) return confirm("click", `click?|${String(o.frontBundle ?? "").toLowerCase()}|${Math.round(o.at.x / 20)},${Math.round(o.at.y / 20)}`, "Want me to click there? I couldn't read what that button is.");
  if (appDenied(o.ax.app, o.ax.bundle)) return deny(DENIED_APP_LINE(o.ax.app || o.frontName));
  const k = axKey(o.ax, o.at, o.double ? "axdouble" : "axclick");
  if (o.ax.role === "AXDockItem" || /com\.apple\.dock/i.test(o.ax.bundle)) return confirm("open_app", k, `Want me to open ${show(o.ax.label, 30) || "that"} from the Dock?`);
  if (o.double && /com\.apple\.finder/i.test(o.ax.bundle)) return confirm("open_app", k, `Want me to open "${show(o.ax.label, 30)}" in Finder?`);
  const label = squash(o.ax.label);
  // in a browser the label comes from the web page, so it can't make a click safe: any button, link or pressable
  // area on a page asks (the extension's checked facts are the way to click those without a card)
  if (isBrowserBundle(o.ax.bundle)) {
    if (TURN_IN.test(label)) return deny(TURN_IN_LINE);
    if (/^(AXButton|AXLink|AXMenuButton|AXPopUpButton|AXMenuItem|AXDisclosureTriangle)$/.test(o.ax.role) || (o.ax.role === "AXGroup" && o.ax.press) || o.ax.press)
      return needsYes(label, "") || COMMIT_WORDS.test(label)
        ? confirm("commit", k, `Want me to click "${show(label, 30)}" on this page? That can send, save or confirm something.`)
        : confirm("click", k, label ? `Want me to click "${show(label, 30)}" on this page?` : "Want me to click that on this page? I can't tell what it does.");
    return ALLOW; // a text box, the page itself, a checkbox
  }
  if (!AX_BUTTONS.test(o.ax.role)) return ALLOW; // a text box, a page, a cell, a checkbox: no commit there
  if (needsYes(label, "") || /^\W*(save|done|reply|share|invite|confirm)\b/i.test(label)) return confirm("commit", k, `Want me to click "${show(label, 30)}"?`);
  if (ambiguousLabel(label)) return confirm("click", k, label ? `Want me to click "${show(label, 20)}"? I can't tell what it does.` : "Want me to click that unlabeled button? I can't tell what it does.");
  return ALLOW;
}
/** Typing in screen mode: only into everyday apps, and never a line break without a yes. A yes covers typing this
 *  exact text into this app. */
export function screenTypeGate(o: { text: string; frontName: string; frontBundle: string | null }): Gate {
  if (appDenied(o.frontName, o.frontBundle)) return deny(DENIED_APP_LINE(o.frontName));
  const b = String(o.frontBundle ?? "").toLowerCase();
  if (/[\r\n]/.test(o.text)) return confirm("type", `type-nl|${b}|${hashText(o.text)}`, `Want me to type that into ${show(o.frontName, 24)}? It has a line break, which can send it.`);
  if (TYPE_OK_BUNDLES.has(b)) return ALLOW;
  return confirm("type", `type|${b}|${hashText(o.text)}`, `Want me to type into ${show(o.frontName, 24)}?`);
}
