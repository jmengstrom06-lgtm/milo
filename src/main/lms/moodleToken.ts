// Moodle sign-in, the way the official Moodle app does it: the student signs in on their school's own Moodle page
// (SSO, Duo, whatever the school uses) inside Milo, then Moodle's "launch" page hands back an app token for that
// student. Milo never sees their password. The token is theirs, kept only on this Mac (encrypted), never in the
// repo or sent anywhere but their own Moodle. Pure: building the launch address and checking what comes back.

import { createHash, randomBytes } from "node:crypto";

/** A fresh one-time value for one sign-in. */
export const newPassport = () => randomBytes(16).toString("hex");

/** Moodle's app-launch page for this site (moodle_mobile_app service; Moodle may force its own URL scheme). (pure) */
export function moodleLaunchUrl(site: string, passport: string, scheme = "moodlemobile"): string {
  const u = new URL("/admin/tool/mobile/launch.php", new URL(site).origin);
  u.searchParams.set("service", "moodle_mobile_app");
  u.searchParams.set("passport", passport);
  u.searchParams.set("urlscheme", scheme);
  return u.href;
}

/** The token from Moodle's hand-back address ("<scheme>://token=<base64 of signature:::token[:::privatetoken]>"),
 *  only if its signature is md5(site URL + passport) for THIS sign-in. Anything else = null. (pure) */
export function moodleTokenFrom(callback: string, site: string, passport: string): string | null {
  const m = String(callback ?? "").match(/^[a-z][a-z0-9+.-]*:\/\/token=([A-Za-z0-9+/=_-]+)\/?$/i);
  if (!m) return null;
  let raw: string;
  try {
    raw = Buffer.from(m[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return null;
  }
  const [sig, token] = raw.split(":::");
  if (!sig || !token || !/^[a-f0-9]{32}$/i.test(token)) return null;
  const origin = new URL(site).origin;
  // Moodle signs with its configured wwwroot: with or without a trailing slash
  const ok = [origin, `${origin}/`].some((root) => createHash("md5").update(root + passport).digest("hex") === sig.toLowerCase());
  return ok ? token : null;
}
