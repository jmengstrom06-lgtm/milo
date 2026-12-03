// Which LMS a school uses, which host Milo may read it from, and whether Milo supports it yet. One place for:
// - detecting the LMS from the school address the student types at first run,
// - the per-student setting ({ kind, host }) and its checks,
// - the host and path rules Milo's main process checks before any read (the Chrome extension keeps its own copy
//   of the same rules in extension/background.js; tests keep the two in step),
// - the waitlist: an LMS Milo can't read yet gets a friendly message, never an error.
// Pure: no Electron here.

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
  blackboard: { kind: "blackboard", name: "Blackboard", status: "preview", suffixes: [".blackboard.com"], paths: /^\/(learn\/api\/public\/v[123]\/|bbcswebdav\/)/, hints: /blackboard|\/ultra\/|\/webapps\/(portal|login)|(^|[./])(bb|learn|blackboard)\./ },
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

export type LmsChoice =
  /** Milo can read this LMS: save { kind, host } and go to sign-in. */
  | { ok: true; kind: LmsKind; host: string; name: string }
  /** Not yet: the friendly waitlist. `kind` when we know which LMS it is. */
  | { ok: false; reason: "waitlist"; kind: LmsKind | null; name: string | null; host: string | null }
  /** That isn't a web address Milo can use (shown as "check the address", never an error). */
  | { ok: false; reason: "address" };

/** What the school address points at, and whether Milo can use it now. `previews` = let preview LMSs through
 *  (for testing with a real account before launch). (pure) */
export function chooseLms(raw: string, previews = false): LmsChoice {
  const u = schoolUrl(raw);
  if (!u) return { ok: false, reason: "address" };
  const host = u.hostname.toLowerCase();
  const kind = detectKind(u);
  if (!kind) {
    const other = OTHER_LMS.find(([re]) => re.test(u.href.toLowerCase()));
    return { ok: false, reason: "waitlist", kind: null, name: other?.[1] ?? null, host };
  }
  const info = LMS_INFO[kind];
  if (info.status === "ready" || previews) return { ok: true, kind, host, name: info.name };
  return { ok: false, reason: "waitlist", kind, name: info.name, host };
}

/** Which LMS an address is: the vendor's own domain first, then words in the address. Null = can't tell. (pure) */
export function detectKind(u: URL): LmsKind | null {
  const host = u.hostname.toLowerCase();
  for (const k of Object.keys(LMS_INFO) as LmsKind[]) if (suffixOk(host, LMS_INFO[k].suffixes)) return k;
  if (/canvas\.net$|instructure-uploads|schoology|sakai/.test(host)) return null;
  const text = `${host}${u.pathname.toLowerCase()}`;
  for (const k of ["d2l", "canvas", "blackboard", "moodle"] as LmsKind[]) if (LMS_INFO[k].hints.test(text)) return k;
  return null;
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

/** The friendly waitlist line (15 words or fewer, like every first-run line). (pure) */
export function waitlistLine(c: LmsChoice): string {
  if (c.ok) return "";
  if (c.reason === "address") return "Hmm, that address didn't work. Try your school's class site link.";
  return c.name ? `${c.name} support is coming soon. You're on the waitlist.` : "I can't read your school's class site yet. You're on the waitlist.";
}
