// Milo's wake word features: log-mel, the same numbers as tools/wakeword/features.py (the training side).
// 16 kHz audio -> 25 ms Hann windows every 10 ms -> 512-point FFT power -> 40 HTK-mel triangles (60 to 7600 Hz)
// -> log(mel + 1e-6). Frame k covers samples [160 k, 160 k + 400). Pure, no dependencies; tests/wakeEngine.test.ts
// checks it against numbers the Python side produced.

export const SR = 16000;
export const WIN = 400;
export const HOP = 160;
export const NFFT = 512;
export const NMEL = 40;
const FMIN = 60;
const FMAX = 7600;

const hzToMel = (f: number) => 2595 * Math.log10(1 + f / 700);
const melToHz = (m: number) => 700 * (10 ** (m / 2595) - 1);

/** [NMEL][NFFT/2+1] triangles (peak 1) on the FFT bin frequencies, kept sparse: first bin + weights. */
const BANK: { lo: number; w: Float64Array }[] = (() => {
  const lo = hzToMel(FMIN);
  const hi = hzToMel(FMAX);
  const pts = Array.from({ length: NMEL + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (NMEL + 1)));
  const out: { lo: number; w: Float64Array }[] = [];
  for (let m = 0; m < NMEL; m++) {
    const a = pts[m];
    const c = pts[m + 1];
    const b = pts[m + 2];
    const all = Array.from({ length: NFFT / 2 + 1 }, (_, k) => {
      const f = (k * SR) / NFFT;
      return Math.max(0, Math.min((f - a) / (c - a), (b - f) / (b - c)));
    });
    const first = all.findIndex((v) => v > 0);
    let last = all.length - 1;
    while (last > 0 && all[last] <= 0) last--;
    out.push(first < 0 ? { lo: 0, w: new Float64Array(0) } : { lo: first, w: Float64Array.from(all.slice(first, last + 1)) });
  }
  return out;
})();

const HANN = Float64Array.from({ length: WIN }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / WIN));

// radix-2 FFT tables for 512 points
const BITS = 9;
const REV = Uint16Array.from({ length: NFFT }, (_, i) => {
  let r = 0;
  for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b);
  return r;
});
const COS = Float64Array.from({ length: NFFT / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / NFFT));
const SIN = Float64Array.from({ length: NFFT / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / NFFT));
const re = new Float64Array(NFFT);
const im = new Float64Array(NFFT);
const pw = new Float64Array(NFFT / 2 + 1);

/** One frame of log-mel from `x[off .. off+400)`, written into out[o .. o+40). */
export function melFrame(x: ArrayLike<number>, off: number, out: Float32Array, o: number): void {
  re.fill(0);
  im.fill(0);
  for (let n = 0; n < WIN; n++) re[REV[n]] = x[off + n] * HANN[n];
  for (let size = 2; size <= NFFT; size <<= 1) {
    const half = size >> 1;
    const step = NFFT / size;
    for (let i = 0; i < NFFT; i += size) {
      for (let j = 0; j < half; j++) {
        const k = j * step;
        const a = i + j;
        const b = a + half;
        const tr = re[b] * COS[k] - im[b] * SIN[k];
        const ti = re[b] * SIN[k] + im[b] * COS[k];
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  for (let k = 0; k <= NFFT / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
  for (let m = 0; m < NMEL; m++) {
    const { lo, w } = BANK[m];
    let s = 0;
    for (let i = 0; i < w.length; i++) s += pw[lo + i] * w[i];
    out[o + m] = Math.log(s + 1e-6);
  }
}

/** [frames x 40] log-mel of a whole clip (tests and the clip-set runner). */
export function logmel(x: Float32Array): Float32Array {
  const n = x.length < WIN ? 0 : Math.floor((x.length - WIN) / HOP) + 1;
  const out = new Float32Array(n * NMEL);
  for (let k = 0; k < n; k++) melFrame(x, k * HOP, out, k * NMEL);
  return out;
}
