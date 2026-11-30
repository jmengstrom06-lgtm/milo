// Schools and their colors, so Milo can wear a scarf in the student's school colors. Colors only: never a
// school's logo, mascot or name on Milo (those are trademarks). Kept on this Mac; both windows read it.

export type School = { id: string; name: string; colors: [string, string]; d2l?: string };

export const SCHOOLS: School[] = [
  { id: "tcu", name: "TCU", colors: ["#4D1979", "#FFFFFF"], d2l: "https://tcu.brightspace.com/d2l/home" },
  { id: "baylor", name: "Baylor", colors: ["#154734", "#FFB81C"] },
  { id: "texas", name: "UT Austin", colors: ["#BF5700", "#FFFFFF"] },
  { id: "tamu", name: "Texas A&M", colors: ["#500000", "#FFFFFF"] },
  { id: "smu", name: "SMU", colors: ["#CC0035", "#354CA1"] },
  { id: "ttu", name: "Texas Tech", colors: ["#CC0000", "#000000"] },
  { id: "rice", name: "Rice", colors: ["#00205B", "#7C7E7F"] },
  { id: "uh", name: "University of Houston", colors: ["#C8102E", "#FFFFFF"] },
  { id: "ou", name: "Oklahoma", colors: ["#841617", "#FDF9D8"] },
  { id: "okstate", name: "Oklahoma State", colors: ["#FF7300", "#000000"] },
  { id: "arkansas", name: "Arkansas", colors: ["#9D2235", "#FFFFFF"] },
  { id: "lsu", name: "LSU", colors: ["#461D7C", "#FDD023"] },
  { id: "alabama", name: "Alabama", colors: ["#9E1B32", "#FFFFFF"] },
  { id: "auburn", name: "Auburn", colors: ["#0C2340", "#E87722"] },
  { id: "uga", name: "Georgia", colors: ["#BA0C2F", "#000000"] },
  { id: "uf", name: "Florida", colors: ["#0021A5", "#FA4616"] },
  { id: "fsu", name: "Florida State", colors: ["#782F40", "#CEB888"] },
  { id: "tennessee", name: "Tennessee", colors: ["#FF8200", "#FFFFFF"] },
  { id: "olemiss", name: "Ole Miss", colors: ["#CE1126", "#14213D"] },
  { id: "michigan", name: "Michigan", colors: ["#00274C", "#FFCB05"] },
  { id: "osu", name: "Ohio State", colors: ["#BB0000", "#666666"] },
  { id: "nd", name: "Notre Dame", colors: ["#0C2340", "#C99700"] },
  { id: "usc", name: "USC", colors: ["#990000", "#FFC72C"] },
  { id: "ucla", name: "UCLA", colors: ["#2D68C4", "#F2A900"] },
  { id: "stanford", name: "Stanford", colors: ["#8C1515", "#FFFFFF"] },
  { id: "duke", name: "Duke", colors: ["#003087", "#FFFFFF"] },
  { id: "unc", name: "UNC", colors: ["#7BAFD4", "#13294B"] },
  { id: "wisconsin", name: "Wisconsin", colors: ["#C5050C", "#FFFFFF"] },
  { id: "minnesota", name: "Minnesota", colors: ["#7A0019", "#FFCC33"] },
  { id: "iowa", name: "Iowa", colors: ["#FFCD00", "#000000"] },
  { id: "pennstate", name: "Penn State", colors: ["#041E42", "#FFFFFF"] },
  { id: "clemson", name: "Clemson", colors: ["#F56600", "#522D80"] },
  { id: "kansas", name: "Kansas", colors: ["#0051BA", "#E8000D"] },
  { id: "kstate", name: "Kansas State", colors: ["#512888", "#FFFFFF"] },
  { id: "mizzou", name: "Missouri", colors: ["#F1B82D", "#000000"] },
  { id: "asu", name: "Arizona State", colors: ["#8C1D40", "#FFC627"] },
  { id: "colorado", name: "Colorado", colors: ["#CFB87C", "#000000"] },
  { id: "oregon", name: "Oregon", colors: ["#154733", "#FEE123"] },
  { id: "uw", name: "Washington", colors: ["#4B2E83", "#B7A57A"] },
  { id: "northwestern", name: "Northwestern", colors: ["#4E2A84", "#FFFFFF"] },
  { id: "vanderbilt", name: "Vanderbilt", colors: ["#000000", "#CFAE70"] },
  { id: "uva", name: "Virginia", colors: ["#232D4B", "#F84C1E"] },
  { id: "indiana", name: "Indiana", colors: ["#990000", "#EEEDEB"] },
  { id: "purdue", name: "Purdue", colors: ["#CEB888", "#000000"] },
];

const hsl = (hex: string) => {
  const n = parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
};
/** True when a color would disappear against Milo's purple body. (pure) */
export function blendsWithMilo(hex: string): boolean {
  const c = hsl(hex);
  return c.s > 0.25 && c.l > 0.12 && c.l < 0.7 && Math.abs(c.h - 275) < 35;
}
/** The scarf color: the school's main color, or its second color when the main one is purple like Milo. (pure) */
export function scarfColor(s: School): string {
  return blendsWithMilo(s.colors[0]) ? s.colors[1] : s.colors[0];
}

const KEY = "milo.school";
type Saved = { id: string; custom?: [string, string]; name?: string; scarf: boolean };
export function readSchool(): (School & { scarf: boolean }) | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null") as Saved | null;
    if (!v) return null;
    const s = v.custom ? { id: "custom", name: v.name || "My school", colors: v.custom } : SCHOOLS.find((x) => x.id === v.id);
    return s ? { ...s, scarf: v.scarf !== false } : null;
  } catch {
    return null;
  }
}
export function saveSchool(v: Saved | null) {
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
    window.dispatchEvent(new Event("milo-school"));
  } catch {
    /* storage off: nothing to remember */
  }
}
/** The scarf Milo wears right now, or none. */
export function currentScarf(): string | undefined {
  const s = readSchool();
  return s && s.scarf ? scarfColor(s) : undefined;
}
