/** Pure (no Electron): safe to unit test.
 *
 * Files Milo will never open for the student: programs, scripts, installers, app bundles and the shortcut files
 * that launch them. Judged from what the file IS (its first bytes, its run-permission bit, whether it's a folder
 * or a link), and its name only as an extra reason to say no.
 */
import fs from "node:fs";
import path from "node:path";

const RUNNABLE_EXT = /\.(app|command|sh|bash|zsh|csh|ksh|fish|tool|terminal|pkg|mpkg|dmg|scpt|scptd|applescript|workflow|action|shortcut|jar|py|rb|pl|php|js|mjs|cjs|exe|bin|run|osascript|webloc|inetloc|fileloc|configprofile|mobileconfig|plugin|kext|prefpane|saver|service|bundle|dylib|so|car|xpc|url|desktop|lnk|bat|cmd|ps1|vbs|msi|deb|rpm|appimage|docm|dotm|xlsm|xltm|xlam|xlsb|pptm|potm|ppam|ppsm|sldm)$/i; // the last ones carry macros

/** Mach-O (32/64-bit, both byte orders, fat binaries), a script's "#!" line, a xar installer (.pkg), or a
 *  Windows program. (Zip files are ordinary: .docx is a zip.) */
export function runnableBytes(head: Uint8Array): boolean {
  if (head.length >= 2 && head[0] === 0x23 && head[1] === 0x21) return true; // #!
  if (head.length >= 4) {
    const w = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
    if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(w)) return true;
    if (head[0] === 0x78 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21) return true; // xar! (pkg)
    if (head[0] === 0x4d && head[1] === 0x5a) return true; // MZ (Windows program)
  }
  return false;
}

/** Why Milo won't open this path, or null if it's an ordinary document. Fails closed on anything it can't read. */
export function whyNotOpen(p: string): string | null {
  const name = path.basename(p);
  const no = `${name} is a program, script or shortcut. I don't open those: open it yourself if you trust it.`;
  let st: fs.Stats;
  let real = p;
  try {
    st = fs.lstatSync(p);
    if (st.isSymbolicLink()) {
      real = fs.realpathSync(p);
      st = fs.statSync(real);
      if (RUNNABLE_EXT.test(real)) return no;
    }
  } catch {
    return "I couldn't find that file.";
  }
  if (RUNNABLE_EXT.test(name)) return no;
  if (st.isDirectory()) return `${name} is a folder or an app, so I left it alone.`;
  if (!st.isFile()) return no;
  if (st.mode & 0o111) return no; // marked as runnable
  try {
    const fd = fs.openSync(real, "r");
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    fs.closeSync(fd);
    if (runnableBytes(head)) return no;
  } catch {
    return "I couldn't read that file, so I left it alone.";
  }
  return null;
}
