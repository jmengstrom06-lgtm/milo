// Which version is newer, and does a downloaded Milo run on this Mac? No Electron in here: the release job asks it too (checks.yml).

/** "0.2.166" > "0.2.160"? (pure) */
export function newer(a: string, b: string): boolean {
  const x = a.replace(/^v/, "").split(".").map(Number);
  const y = b.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** The macOS a downloaded app needs when this Mac has an older one ("13.0"), "?" when that can't be told, null when it runs here. (pure) */
export function needsMacOS(plist: string, have: string): string | null {
  const need = plist.match(/<key>LSMinimumSystemVersion<\/key>\s*<string>\s*(\d+(?:\.\d+)*)\s*<\/string>/)?.[1];
  if (!need || !/^\d/.test(have)) return "?";
  return newer(need, have) ? need : null;
}
