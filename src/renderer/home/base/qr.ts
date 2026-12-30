// A square code, made right here (the connect code is never sent anywhere to be drawn). One size is all Aevos needs: version 4,
// level M, capital letters and numbers: up to 90 of them. Pure (tests/phoneRun.test.ts; read back with a real reader once).
const ABC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:", SIZE = 33, DATA = 64, EC = 18; // (two blocks of 32, each with 18 that mend it)
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = x & 128 ? ((x << 1) ^ 0x11d) & 255 : x << 1) (EXP[i] = EXP[i + 255] = x), (LOG[x] = i);
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function mend(data: number[]): number[] {
  let gen = [1];
  for (let i = 0; i < EC; i++) gen = [...gen, 0].map((c, j) => c ^ mul(j ? gen[j - 1] : 0, EXP[i]));
  const r = [...data, ...Array<number>(EC).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) gen.forEach((g, j) => (r[i + j] ^= mul(g, f))); }
  return r.slice(data.length);
}
/** Rows of dark (true) and light. null: it doesn't fit, or has other letters in it. */
export function qrOf(text: string): boolean[][] | null {
  if (!text || text.length > 90 || [...text].some((c) => !ABC.includes(c))) return null;
  let bits = "0010" + text.length.toString(2).padStart(9, "0");
  for (let i = 0; i < text.length; i += 2) bits += i + 1 < text.length ? (ABC.indexOf(text[i]) * 45 + ABC.indexOf(text[i + 1])).toString(2).padStart(11, "0") : ABC.indexOf(text[i]).toString(2).padStart(6, "0");
  bits += "0".repeat(Math.min(4, DATA * 8 - bits.length));
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const bytes = bits.match(/.{8}/g)!.map((b) => parseInt(b, 2));
  for (let i = 0; bytes.length < DATA; i++) bytes.push(i % 2 ? 0x11 : 0xec);
  const blocks = [bytes.slice(0, 32), bytes.slice(32)], ec = blocks.map(mend);
  const all = [...Array.from({ length: 32 }, (_, i) => blocks.map((b) => b[i])).flat(), ...Array.from({ length: EC }, (_, i) => ec.map((b) => b[i])).flat()];
  const stream = all.map((b) => b.toString(2).padStart(8, "0")).join("") + "0".repeat(7);

  const m: (boolean | null)[][] = Array.from({ length: SIZE }, () => Array<boolean | null>(SIZE).fill(null));
  const set = (r: number, c: number, v: boolean) => { if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) m[r][c] = v; };
  for (const [r, c] of [[0, 0], [0, SIZE - 7], [SIZE - 7, 0]]) for (let i = -1; i < 8; i++) for (let j = -1; j < 8; j++) { const e = Math.max(Math.abs(i - 3), Math.abs(j - 3)); set(r + i, c + j, e !== 2 && e !== 4); }
  for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) set(26 + i, 26 + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  for (let i = 8; i < SIZE - 8; i++) (m[6][i] = i % 2 === 0), (m[i][6] = i % 2 === 0);
  /** what kind of code it is, and which mask: twice */
  const kind = (mask: number, put: (r: number, c: number, v: boolean) => void) => {
    let d = mask << 10; // (level M is 00)
    for (let i = 14; i >= 10; i--) if ((d >> i) & 1) d ^= 0x537 << (i - 10);
    const f = ((mask << 10) | d) ^ 0x5412, bit = (i: number) => ((f >> i) & 1) === 1;
    for (let i = 0; i < 6; i++) put(i, 8, bit(i)), put(8, i, bit(14 - i));
    put(7, 8, bit(6)), put(8, 8, bit(7)), put(8, 7, bit(8));
    for (let i = 0; i < 8; i++) put(8, SIZE - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) put(SIZE - 15 + i, 8, bit(i));
    put(SIZE - 8, 8, true);
  };
  kind(0, set);
  const free: [number, number][] = [];
  for (let c = SIZE - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c--;
    for (let i = 0; i < SIZE; i++) for (const cc of [c, c - 1]) { const r = up ? SIZE - 1 - i : i; if (m[r][cc] === null) free.push([r, cc]); }
  }
  const MASKS: ((r: number, c: number) => boolean)[] = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
  /** the one that is easiest to read: few long runs, few blocks of one colour, about as much dark as light */
  const bad = (g: boolean[][]) => {
    let n = 0, dark = 0;
    for (const lines of [g, g[0].map((_, c) => g.map((r) => r[c]))]) for (const l of lines) for (const run of l.map(Number).join("").match(/0+|1+/g)!) if (run.length > 4) n += run.length - 2;
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) { dark += +g[r][c]; if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) n += 3; }
    return n + Math.floor(Math.abs((dark * 100) / (SIZE * SIZE) - 50) / 5) * 10;
  };
  let best: boolean[][] | null = null, least = Infinity;
  MASKS.forEach((mask, k) => {
    const g = m.map((r) => r.map((x) => !!x));
    free.forEach(([r, c], i) => (g[r][c] = (stream[i] === "1") !== mask(r, c)));
    kind(k, (r, c, v) => void (g[r][c] = v));
    const n = bad(g);
    if (n < least) (least = n), (best = g);
  });
  return best;
}
/** The dark squares as one path, in a box of 41 by 41 (with the quiet edge a camera needs). */
export const qrPath = (g: boolean[][]): string => g.flatMap((l, r) => l.flatMap((d, c) => (d ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join("");
export const QR_BOX = SIZE + 8;
