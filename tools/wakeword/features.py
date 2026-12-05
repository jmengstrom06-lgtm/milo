"""Milo's wake word features: log-mel, written from scratch (no third-party model). The app computes the SAME
numbers in TypeScript (src/main/wakeFeatures.ts); tests/wakeEngine.test.ts checks the two agree on a fixed clip.

16 kHz audio -> 25 ms Hann windows every 10 ms -> 512-point FFT power -> 40 HTK-mel triangles (60 to 7600 Hz)
-> log(mel + 1e-6). Frame k covers samples [160 k, 160 k + 400).
"""

import numpy as np

SR = 16000
WIN = 400
HOP = 160
NFFT = 512
NMEL = 40
FMIN = 60.0
FMAX = 7600.0
CTX = 100  # frames the classifier sees (1.0 s)
STEP = 8  # frames per engine step (80 ms)


def hz_to_mel(f):
    return 2595.0 * np.log10(1.0 + np.asarray(f, dtype=np.float64) / 700.0)


def mel_to_hz(m):
    return 700.0 * (10.0 ** (np.asarray(m, dtype=np.float64) / 2595.0) - 1.0)


def mel_bank() -> np.ndarray:
    """[NMEL, NFFT/2+1] triangles, peak 1, on the FFT bin frequencies."""
    pts = mel_to_hz(np.linspace(hz_to_mel(FMIN), hz_to_mel(FMAX), NMEL + 2))
    freqs = np.arange(NFFT // 2 + 1) * SR / NFFT
    fb = np.zeros((NMEL, NFFT // 2 + 1), dtype=np.float64)
    for m in range(NMEL):
        lo, c, hi = pts[m], pts[m + 1], pts[m + 2]
        up = (freqs - lo) / (c - lo)
        down = (hi - freqs) / (hi - c)
        fb[m] = np.maximum(0.0, np.minimum(up, down))
    return fb


_FB = mel_bank()
_HANN = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(WIN) / WIN)).astype(np.float64)


def logmel(x: np.ndarray) -> np.ndarray:
    """[frames, NMEL] float32 for a float signal in [-1, 1]."""
    x = np.asarray(x, dtype=np.float64)
    n = 0 if len(x) < WIN else (len(x) - WIN) // HOP + 1
    if n == 0:
        return np.zeros((0, NMEL), dtype=np.float32)
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n)[:, None]
    fr = x[idx] * _HANN[None, :]
    spec = np.fft.rfft(fr, n=NFFT, axis=1)
    pw = spec.real ** 2 + spec.imag ** 2
    return np.log(pw @ _FB.T + 1e-6).astype(np.float32)
