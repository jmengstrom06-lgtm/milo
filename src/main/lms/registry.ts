// Which LMS a school uses, which host Milo may read it from, and whether Milo supports it yet. One place for:
// - detecting the LMS from the school address the student types at first run,
// - the per-student setting ({ kind, host }) and its checks,
// - the host and path rules Milo's main process checks before any read (the Chrome extension keeps its own copy
//   of the same rules in extension/background.js; tests keep the two in step),
// - the waitlist: an LMS Milo can't read yet gets a friendly message, never an error.
// Pure: no Electron here.

import { domainToUnicode } from "node:url";

export type LmsKind = "d2l" | "canvas" | "blackboard" | "moodle";
/** ready = works today. preview = the adapter is built and passes against the test servers, but hasn't been
 *  checked with a real school account yet: students still see the waitlist unless previews are turned on. */
export type LmsStatus = "ready" | "preview";

export type LmsInfo = {
  kind: LmsKind;
  name: string;
  status: LmsStatus;
  /** Host suffixes the vendor hosts schools on. Any other host must be the exact one the student set. */
  suffixes: string[];
  /** Paths Milo reads data from on this LMS (read-only API and file paths). */
  paths: RegExp;
  /** Address words that point at this LMS on a school's own domain. */
  hints: RegExp;
};

export const LMS_INFO: Record<LmsKind, LmsInfo> = {
  d2l: { kind: "d2l", name: "D2L Brightspace", status: "ready", suffixes: [".brightspace.com", ".d2l.com", ".desire2learn.com"], paths: /^\/(d2l|content)\//, hints: /\/d2l\/|brightspace|desire2learn|(^|[./])d2l\./ },
  canvas: { kind: "canvas", name: "Canvas", status: "preview", suffixes: [".instructure.com"], paths: /^\/(api\/v1\/|files\/\d+\/download)/, hints: /instructure|(^|[./])canvas\./ },
  blackboard: { kind: "blackboard", name: "Blackboard", status: "preview", suffixes: [".blackboard.com"], paths: /^\/(learn\/api\/public\/v[123]\/|bbcswebdav\/)/, hints: /blackboard|\/ultra\/|\/webapps\/(portal|login)/ },
  moodle: { kind: "moodle", name: "Moodle", status: "preview", suffixes: [".moodlecloud.com"], paths: /^\/(webservice\/rest\/server\.php$|webservice\/pluginfile\.php\/)/, hints: /moodle|\/login\/index\.php|\/my\/courses\.php|\/course\/view\.php/ },
};

/** Systems students name that Milo doesn't read at all yet: always the waitlist. */
const OTHER_LMS: [RegExp, string][] = [
  [/schoology/, "Schoology"],
  [/sakai/, "Sakai"],
  [/classroom\.google/, "Google Classroom"],
  [/canvas\.net|instructure-uploads/, "Canvas"],
];

/** A hostname a student could really have: letters, digits and hyphens in at least two labels, no IP address,
 *  no localhost, no trailing dot, no port or credentials. Lower case. Null if it isn't one. (pure) */
export function cleanHost(raw: unknown): string | null {
  const h = String(raw ?? "").trim().toLowerCase();
  if (!h || h.length > 253 || h.endsWith(".")) return null;
  const labels = h.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // an IPv4 address
  if (/^(localhost|local|internal|invalid|test|example)$/.test(labels[labels.length - 1])) return null;
  return h;
}

/** The school address as a URL: https only, no credentials, no port. Bare hosts get https://. Null if not usable. */
export function schoolUrl(raw: string): URL | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  return cleanHost(u.hostname) ? u : null;
}

const suffixOk = (host: string, suffixes: string[]) => suffixes.some((d) => host.endsWith(d) && host.length > d.length);

export type LmsPick = LmsKind | "other";
export type LmsChoice =
  /** Milo can read this LMS: `sure` = the host is on the vendor's own domain; otherwise the student must confirm
   *  the address (main shows the domain and asks) before it's saved. */
  | { ok: true; kind: LmsKind; host: string; name: string; sure: boolean }
  /** Not yet: the friendly waitlist. `kind` when we know which LMS it is. */
  | { ok: false; reason: "waitlist"; kind: LmsKind | null; name: string | null; host: string | null }
  /** Can't tell which system this is: ask the student (one tap). `guess` = what the address hints at. */
  | { ok: false; reason: "ask"; host: string; guess: LmsKind | null }
  /** Moodle in a folder of the school's site (school.edu/moodle): not supported yet (waitlist line, no sign-in loop). */
  | { ok: false; reason: "subpath"; kind: LmsKind; host: string }
  /** That isn't a web address Milo can use (shown as "check the address", never an error). */
  | { ok: false; reason: "address" };

/** Which LMS an address is. `sure` only on the vendor's own domain; words in the address are a guess. (pure) */
export function detectLms(u: URL): { kind: LmsKind | null; sure: boolean } {
  const host = u.hostname.toLowerCase();
  for (const k of Object.keys(LMS_INFO) as LmsKind[]) if (suffixOk(host, LMS_INFO[k].suffixes)) return { kind: k, sure: true };
  if (/canvas\.net$|instructure-uploads|schoology|sakai/.test(host)) return { kind: null, sure: false };
  const text = `${host}${u.pathname.toLowerCase()}`;
  for (const k of ["d2l", "canvas", "blackboard", "moodle"] as LmsKind[]) if (LMS_INFO[k].hints.test(text)) return { kind: k, sure: false };
  return { kind: null, sure: false };
}
export const detectKind = (u: URL): LmsKind | null => detectLms(u).kind;

/** Moodle's own top-level folders: a first path folder that isn't one of these means Moodle lives in a subfolder. */
const MOODLE_ROOT = /^\/(?:$|(?:my|login|course|mod|admin|user|calendar|grade|webservice|blocks|message|index\.php|pluginfile\.php)(?:\/|$))/;

/** The "my school uses D2L" flow (first run): exactly the old behavior, D2L for any usable address, except an
 *  address on another LMS vendor's own domain (then it's that LMS's waitlist). Never a guess from words. (pure) */
export function d2lFlowChoice(raw: string): { d2l: true } | { d2l: false; choice: LmsChoice } {
  const u = schoolUrl(raw);
  const d = u ? detectLms(u) : { kind: null, sure: false };
  if (!u || !d.sure || d.kind === "d2l" || !d.kind) return { d2l: true };
  return { d2l: false, choice: chooseLms(raw, false, d.kind) };
}

/** What the school address points at, and whether Milo can use it now. `picked` = the system the student tapped
 *  when we asked. `previews` = let preview LMSs through (testing with a real account before launch). (pure) */
export function chooseLms(raw: string, previews = false, picked?: LmsPick): LmsChoice {
  const u = schoolUrl(raw);
  if (!u) return { ok: false, reason: "address" };
  const host = u.hostname.toLowerCase();
  const d = detectLms(u);
  if (picked === "other") return { ok: false, reason: "waitlist", kind: null, name: null, host };
  const other = OTHER_LMS.find(([re]) => re.test(u.href.toLowerCase()));
  if (!picked && !d.sure && other) return { ok: false, reason: "waitlist", kind: null, name: other[1], host };
  // the vendor's domain decides; otherwise only the student does (a word in the address is just a guess)
  const kind = d.sure ? d.kind! : picked && picked in LMS_INFO ? (picked as LmsKind) : null;
  if (!kind) return { ok: false, reason: "ask", host, guess: d.kind };
  const info = LMS_INFO[kind];
  if (kind === "moodle" && !MOODLE_ROOT.test(u.pathname)) return { ok: false, reason: "subpath", kind, host };
  if (info.status === "ready" || previews) return { ok: true, kind, host, name: info.name, sure: d.sure && d.kind === kind };
  return { ok: false, reason: "waitlist", kind, name: info.name, host };
}

// ---------- the per-student setting ----------
export type LmsSetting = { kind: LmsKind; host: string };
/** A saved setting, checked again on load (a hand-edited file can't widen what Milo reads). Null if bad. (pure) */
export function checkSetting(v: unknown): LmsSetting | null {
  if (!v || typeof v !== "object") return null;
  const { kind, host } = v as { kind?: unknown; host?: unknown };
  if (typeof kind !== "string" || !(kind in LMS_INFO)) return null;
  const h = cleanHost(host);
  return h ? { kind: kind as LmsKind, host: h } : null;
}

/** May Milo read this URL for this student? https, no credentials or port, the student's exact host (or, on the
 *  vendor's own domain, that same host), and one of the LMS's data paths. Returns the URL or null. (pure) */
export function lmsUrlOk(setting: LmsSetting, href: unknown): URL | null {
  const s = checkSetting(setting);
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(String(href ?? ""));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  if (u.hostname.toLowerCase() !== s.host) return null;
  return LMS_INFO[s.kind].paths.test(u.pathname) ? u : null;
}

/** The friendly line for anything but "go ahead" (15 words or fewer, like every first-run line). (pure) */
export function waitlistLine(c: LmsChoice): string {
  if (c.ok) return "";
  if (c.reason === "address") return "Hmm, that address didn't work. Try your school's class site link.";
  if (c.reason === "ask") return "Which system does your school use?";
  if (c.reason === "subpath") return "Moodle in a school subfolder isn't supported yet. You're on the waitlist.";
  return c.name ? `${c.name} support is coming soon. You're on the waitlist.` : "I can't read your school's class site yet. You're on the waitlist.";
}

/** Saving a setting: the first one on the vendor's own domain needs nothing more; a school's own domain, or any
 *  change to a saved one, needs the student to confirm the address (main shows it). (pure) */
export function needsConfirm(existing: LmsSetting | null, next: LmsSetting, sure: boolean): "none" | "domain" | "change" {
  if (existing && (existing.host !== next.host || existing.kind !== next.kind)) return "change";
  if (existing) return "none";
  return sure ? "none" : "domain";
}

// ---------- sign-in windows ----------
/** Public suffixes a school's domain sits under (school.ac.uk, not ac.uk). Small on purpose: the common school ones. */
const PUBLIC_2 = new Set(["ac.uk", "co.uk", "org.uk", "edu.au", "com.au", "ac.nz", "co.nz", "ac.za", "edu.sg", "edu.hk", "ac.jp", "ac.kr", "edu.cn", "ac.in", "edu.in", "edu.mx", "edu.br", "com.br", "edu.ar", "edu.co", "edu.tr", "ac.il", "edu.pl", "edu.my", "edu.ph", "edu.pk", "ac.at", "ac.be", "gc.ca", "qc.ca", "on.ca", "k12.ca.us", "ac.ae", "edu.sa", "edu.eg", "ac.th", "edu.vn"]);
/** The registrable domain of a host (school.edu for moodle.school.edu, school.ac.uk for vle.school.ac.uk). (pure) */
export function siteOf(host: string): string {
  const l = host.toLowerCase().split(".");
  for (const n of [3, 2]) if (l.length > n && PUBLIC_2.has(l.slice(-n).join("."))) return l.slice(-(n + 1)).join(".");
  return l.slice(-2).join(".");
}
/** Sign-in services a school may send the student through (its own domain is allowed separately). */
const SSO = /(^|\.)(okta\.com|oktapreview\.com|microsoftonline\.com|duosecurity\.com|onelogin\.com|pingone\.com|auth0\.com)$|^(accounts\.google\.com|login\.live\.com|login\.microsoft\.com)$/;
/** May the Moodle sign-in window go here? The school's host, its own registrable domain (its CAS or IdP lives
 *  there), or a known sign-in service. (pure) */
export function signInNavOk(schoolHost: string, url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  const site = siteOf(schoolHost);
  return h === schoolHost || h === site || h.endsWith(`.${site}`) || SSO.test(h);
}

/** The school domain as the confirm dialog shows it: readable letters for an international domain, the raw form
 *  beside it with a warning (look-alike letters), and the end kept when it's long (the end is what matters). (pure) */
export function displayHost(host: string, max = 64): { text: string; warn: string | null } {
  const ascii = host.toLowerCase();
  const fit = (h: string) => (h.length > max ? `…${h.slice(-(max - 1))}` : h);
  const uni = ascii.split(".").some((l) => l.startsWith("xn--")) ? domainToUnicode(ascii) : ascii;
  if (!uni || uni === ascii) return { text: fit(ascii), warn: null };
  return { text: `${fit(uni)} (${fit(ascii)})`, warn: "This address uses unusual letters. Make sure it's exactly your school's site." };
}
